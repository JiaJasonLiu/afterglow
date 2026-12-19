// Library sync: the /api/sync handler and the client engine, wired together
// in-process (fake IndexedDB, fetch routed straight into the handler).
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { handleSync, type LibraryDoc, type SyncStore } from '../api/sync.ts';
import type { MediaItem } from '../src/engine/types.ts';

// In-memory stand-in for Redis with the same check-and-set rule
function memoryStore(): SyncStore & { doc: LibraryDoc } {
  const s = {
    doc: { version: 0, items: [], dismissed: [] } as LibraryDoc,
    async version() { return s.doc.version; },
    async read() { return structuredClone(s.doc); },
    async write(base: number, items: unknown[], dismissed?: unknown[]) {
      if (base !== s.doc.version) return null;
      s.doc = { version: s.doc.version + 1, items: structuredClone(items), dismissed: structuredClone(dismissed ?? s.doc.dismissed) };
      return s.doc.version;
    },
  };
  return s;
}

// ─── Server handler ─────────────────────────────────────────────────────────
{
  const store = memoryStore();
  const call = (method: string, body?: unknown) =>
    handleSync(new Request('https://t/api/sync', { method, body: body === undefined ? undefined : JSON.stringify(body) }), store);

  assert.deepEqual(await (await call('GET')).json(), { version: 0, items: [], dismissed: [] });
  let res = await call('PUT', { baseVersion: 0, items: [{ id: 'a' }] });
  assert.deepEqual(await res.json(), { version: 1 });

  // stale base version is refused and gets the current doc back
  res = await call('PUT', { baseVersion: 0, items: [] });
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { version: 1, items: [{ id: 'a' }], dismissed: [] });

  // two writers racing from the same base: exactly one wins
  const results = await Promise.all([
    call('PUT', { baseVersion: 1, items: [{ id: 'x' }] }),
    call('PUT', { baseVersion: 1, items: [{ id: 'y' }] }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);

  // dismissed is stored when sent, and kept when an older build's PUT leaves it out
  const base = store.doc.version;
  await call('PUT', { baseVersion: base, items: [], dismissed: [{ id: 'tv-9' }] });
  await call('PUT', { baseVersion: base + 1, items: [{ id: 'b' }] });
  assert.deepEqual(store.doc.dismissed, [{ id: 'tv-9' }]);

  // an edit sends only what it touched: changed titles replace or join, removed ones go, the rest stay
  await call('PUT', { baseVersion: store.doc.version, items: [{ id: 'a', n: 1 }, { id: 'b' }, { id: 'c' }] });
  res = await call('PUT', { baseVersion: store.doc.version, changed: [{ id: 'a', n: 2 }, { id: 'd' }], removed: ['b'] });
  assert.equal(res.status, 200);
  assert.deepEqual(store.doc.items, [{ id: 'a', n: 2 }, { id: 'c' }, { id: 'd' }]);
  assert.deepEqual(store.doc.dismissed, [{ id: 'tv-9' }]);
  // built on an old version, it's refused like a whole-library push
  res = await call('PUT', { baseVersion: store.doc.version - 1, changed: [{ id: 'z' }], removed: [] });
  assert.equal(res.status, 409);
  assert.equal(((await res.json()) as LibraryDoc).items.length, 3);

  // a device already on the stored version is told so without the library being sent
  const get = (query: string) => handleSync(new Request(`https://t/api/sync${query}`), store);
  assert.deepEqual(await (await get(`?have=${store.doc.version}`)).json(), { version: store.doc.version });
  assert.equal(((await (await get(`?have=${store.doc.version - 1}`)).json()) as LibraryDoc).items.length, 3);

  for (const bad of [null, {}, { baseVersion: 1, changed: [] }, { baseVersion: 1, changed: [{}], removed: [] }, { baseVersion: '1', items: [] }, { baseVersion: 1.5, items: [] }, { baseVersion: 1, items: {} }, { baseVersion: 1, items: [], dismissed: 'x' }]) {
    assert.equal((await call('PUT', bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await call('DELETE')).status, 405);

  // the deployed handler checks the session before touching Redis
  process.env.SESSION_SECRET = 'test-secret';
  const { GET: deployedGet } = await import('../api/sync.ts');
  assert.equal((await deployedGet(new Request('https://t/api/sync'))).status, 401);
  console.log('✓ sync handler tests passed');
}

// ─── Client engine ──────────────────────────────────────────────────────────
(globalThis as any).document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
(globalThis as any).window = new EventTarget();
URL.createObjectURL = () => 'blob:fake';
URL.revokeObjectURL = () => {};

const server = memoryStore();
let offline = false;
let signedOut = false;
const tmdbCalls: string[] = [];
const syncCalls: { method: string; url: string; body?: { items?: unknown[]; changed?: MediaItem[]; removed?: string[] } }[] = [];
let tmdbFails = false;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  if (offline) throw new TypeError('fetch failed');
  if (url.startsWith('/api/tmdb')) {
    tmdbCalls.push(url);
    if (tmdbFails) return new Response('{}', { status: 500 });
    return Response.json({ status: 'Returning Series', next_episode_to_air: { season_number: 2, episode_number: 1, name: 'Back', air_date: '2027-01-05' } });
  }
  if (!url.startsWith('/api/sync')) return new Response(null, { status: 404 });
  if (signedOut) return new Response(null, { status: 401 });
  syncCalls.push({ method: init?.method ?? 'GET', url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
  return handleSync(new Request('https://t' + url, init), server);
}) as typeof fetch;

const store = await import('../src/engine/store.ts');
const { startSync, syncNow } = await import('../src/engine/sync.ts');

const movie = (id: number, over: Partial<MediaItem> = {}): MediaItem => ({
  id: `movie-${id}`, tmdbId: id, type: 'movie', isAnime: false, title: `Movie ${id}`,
  overview: '', genres: [], status: 'plan', rating: 0, note: '', addedAt: 1, ...over,
});
const serverItems = () => server.doc.items as MediaItem[];

// existing local library is uploaded on first sync
await store.importJson(JSON.stringify({ app: 'afterglow', items: [movie(1), movie(2)] }));
await store.init();
await startSync();
assert.equal(server.doc.version, 1);
assert.deepEqual(serverItems().map((i) => i.id).sort(), ['movie-1', 'movie-2']);

// local edit is pushed
store.setRating('movie-1', 4);
await syncNow();
assert.equal(server.doc.version, 2);
assert.equal(serverItems().find((i) => i.id === 'movie-1')!.rating, 4);

// another device's change is pulled in, including a delete
server.doc = { version: 3, items: [movie(1, { rating: 4, note: 'from phone' }), movie(3)] };
await syncNow();
assert.deepEqual(Object.keys(store.getState().items).sort(), ['movie-1', 'movie-3']);
assert.equal(store.getState().items['movie-1'].note, 'from phone');

// stale tab: server moved on, local edit is refused, server copy wins, user is told
server.doc = { version: 4, items: [movie(1, { rating: 5 })] };
store.setNote('movie-1', 'stale edit');
await syncNow();
assert.equal(server.doc.version, 4);
assert.equal(store.getState().items['movie-1'].note, '');
assert.equal(store.getState().items['movie-1'].rating, 5);
assert.match(store.getState().syncNotice, /another device/);
store.setSyncNotice('');

// offline edit is kept and pushed once the network is back; the offline notice clears
offline = true;
store.setRating('movie-1', 2);
await syncNow();
assert.match(store.getState().syncNotice, /Offline/);
assert.equal(server.doc.version, 4);
offline = false;
await syncNow();
assert.equal(server.doc.version, 5);
assert.equal(serverItems()[0].rating, 2);
assert.equal(store.getState().syncNotice, '');

// signed out: told to sign in, nothing lost
signedOut = true;
store.setRating('movie-1', 3);
await syncNow();
assert.match(store.getState().syncNotice, /Signed out/);
signedOut = false;
await syncNow();
assert.equal(serverItems()[0].rating, 3);

// server wiped (version back to 0): this device re-uploads instead of emptying itself
server.doc = { version: 0, items: [] };
await syncNow();
assert.equal(server.doc.version, 1);
assert.equal(serverItems()[0].id, 'movie-1');

// not interested syncs both ways, and a server copy from before it existed doesn't break the client
store.dismiss('tv-77', 'Some Show');
store.dismiss('tv-77', 'Some Show');
await syncNow();
assert.deepEqual(server.doc.dismissed.map((d: any) => d.id), ['tv-77']);
server.doc = { version: server.doc.version + 1, items: server.doc.items, dismissed: [{ id: 'movie-8', title: 'M', at: 1 }] };
await syncNow();
assert.deepEqual(store.getState().dismissed.map((d) => d.id), ['movie-8']);
store.undismiss('movie-8');
await syncNow();
assert.deepEqual(server.doc.dismissed, []);
server.doc = { version: server.doc.version + 1, items: server.doc.items } as LibraryDoc;
await syncNow();
assert.deepEqual(store.getState().dismissed, []);

console.log('✓ sync client tests passed');

// ─── Airing checks for the schedule ─────────────────────────────────────────
{
  const show: MediaItem = { ...movie(50), id: 'tv-50', tmdbId: 50, type: 'tv', seasons: [], watched: {} };
  server.doc = { version: 9, items: [show] };
  await syncNow();
  const before = server.doc.version;

  // a failed check doesn't count as checked
  tmdbFails = true;
  await assert.rejects(store.refreshAiring('tv-50'));
  tmdbFails = false;

  // overlapping checks (tab reopened mid-check) share one request
  tmdbCalls.length = 0;
  await Promise.all([store.refreshAiring('tv-50'), store.refreshAiring('tv-50')]);
  assert.equal(tmdbCalls.length, 1);
  assert.equal(store.getState().items['tv-50'].airing?.next?.airDate, '2027-01-05');

  // checked once per session after that
  await store.refreshAiring('tv-50');
  assert.equal(tmdbCalls.length, 1);

  // the change syncs like any edit
  await syncNow();
  assert.equal(server.doc.version, before + 1);
  assert.equal((serverItems()[0] as MediaItem).airing?.status, 'Returning Series');
  console.log('✓ airing check tests passed');
}

// ─── Adding from Explore or search: shown as added before TMDB answers ──────
{
  tmdbFails = true;
  tmdbCalls.length = 0;
  const result = { tmdbId: 60, type: 'movie' as const, title: 'Sixty', overview: '', isAnime: false };
  const first = store.addFromSearch(result);
  assert.deepEqual(store.getState().adding, ['movie-60']);
  await store.addFromSearch(result); // a second tap while the first is in flight does nothing
  await assert.rejects(first);
  assert.equal(tmdbCalls.length, 1);
  // the failure clears the pending add, so the title shows again
  assert.deepEqual(store.getState().adding, []);
  assert.equal(store.getState().items['movie-60'], undefined);
  tmdbFails = false;
  console.log('✓ optimistic add tests passed');
}
// ─── A push carries only the titles an edit touched; a pull skips the download when nothing moved ──
{
  await syncNow();
  await store.importJson(JSON.stringify({ app: 'afterglow', items: [movie(70), movie(71), movie(72)] }));
  await syncNow();
  const total = serverItems().length;

  syncCalls.length = 0;
  store.setRating('movie-71', 3);
  store.removeItem('movie-72');
  await syncNow();
  const put = syncCalls.find((c) => c.method === 'PUT')!;
  assert.equal(put.body!.items, undefined);
  assert.deepEqual(put.body!.changed!.map((i) => i.id), ['movie-71']);
  assert.deepEqual(put.body!.removed, ['movie-72']);
  assert.equal(serverItems().length, total - 1);
  assert.equal(serverItems().find((i) => i.id === 'movie-71')!.rating, 3);
  assert.equal(serverItems().find((i) => i.id === 'movie-70')!.title, 'Movie 70');

  // nothing changed anywhere: the pull asks by version and gets no library back
  syncCalls.length = 0;
  const kept = store.getState().items;
  await syncNow();
  assert.deepEqual(syncCalls.map((c) => `${c.method} ${c.url}`), [`GET /api/sync?have=${server.doc.version}`]);
  assert.equal(store.getState().items, kept);

  // an edit that couldn't be sent is remembered on the device until it has been
  const { idb, STORE_META } = await import('../src/engine/db.ts');
  offline = true;
  store.setRating('movie-70', 5);
  await syncNow();
  assert.deepEqual(await idb.get(STORE_META, 'syncPending'), ['movie-70']);
  offline = false;
  await syncNow();
  assert.equal(serverItems().find((i) => i.id === 'movie-70')!.rating, 5);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(await idb.get(STORE_META, 'syncPending'), undefined);
  store.setSyncNotice('');
  console.log('✓ partial push and version-only pull tests passed');
}

// ─── Completed and fully watched go together ────────────────────────────────
{
  await store.importJson(JSON.stringify({ app: 'afterglow', items: [movie(80), movie(81, { watchedAt: 5, status: 'onhold' })] }));
  const status = (n: number) => store.getState().items[`movie-${n}`].status;
  store.setStatus('movie-80', 'completed'); // not watched: Completed can't be picked
  assert.equal(status(80), 'plan');
  store.toggleMovieWatched('movie-80');
  for (const s of ['plan', 'watching', 'onhold', 'dropped'] as const) store.setStatus('movie-80', s);
  assert.equal(status(80), 'completed'); // watched: nothing else can be
  store.toggleMovieWatched('movie-80');
  store.setStatus('movie-80', 'onhold');
  assert.equal(status(80), 'onhold');
  // a title saved fully watched under another status can be put right
  store.setStatus('movie-81', 'completed');
  assert.equal(status(81), 'completed');
  console.log('✓ status rule tests passed');
}

// ─── Edits that change nothing don't sync; a damaged import is refused whole ──
{
  await syncNow();
  const before = server.doc.version;
  const id = Object.keys(store.getState().items)[0];
  const item = store.getState().items[id];
  store.setNote(id, item.note);
  store.setRating(id, item.rating);
  store.setEmotion(id, item.emotion);
  store.setStatus(id, item.status);
  await syncNow();
  assert.equal(server.doc.version, before);

  const count = Object.keys(store.getState().items).length;
  await assert.rejects(store.importJson('not json'), /Not an Afterglow export file/);
  await assert.rejects(
    store.importJson(JSON.stringify({ app: 'afterglow', items: [item, { id: 'tv-1' }, null] })),
    /damaged/,
  );
  assert.equal(Object.keys(store.getState().items).length, count);
  console.log('✓ no-op edit and import validation tests passed');
}
process.exit(0); // don't wait on the pending debounce timer
