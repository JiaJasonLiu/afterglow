// ─── Keeps this device's library in step with /api/sync ──────────────────────
// Pull when the app opens or comes back to the foreground, push shortly after each
// local edit. A pull only downloads the library if its version moved; a push sends
// only the titles that changed. The server refuses a push built on an old version
// (409); then the server copy wins and the user is told their last edit didn't save.

import { idb, STORE_META } from './db.ts';
import { getState, onLocalChange, replaceLibrary, setSyncNotice } from './store.ts';
import type { DismissedTitle, MediaItem } from './types.ts';

const VERSION_KEY = 'syncVersion';
const PENDING_KEY = 'syncPending';
const PUSH_DELAY_MS = 1000;

interface LibraryDoc {
  version: number;
  items: MediaItem[];
  dismissed?: DismissedTitle[];
}

let version = 0;
let dirty = false;
// ids of titles changed or removed here that the server doesn't have yet; saved, so closing the app mid-edit doesn't lose them
const pending = new Set<string>();
let inFlight: string[] = [];
// the library as of the last change sync saw, to tell which titles an edit touched
let seen: Record<string, MediaItem> = {};
let pushTimer: ReturnType<typeof setTimeout> | undefined;
// Offline / server-error notices clear themselves once a request gets through
let transientNotice = false;
// Pulls and pushes run one at a time, in order
let queue: Promise<void> = Promise.resolve();

export async function startSync(): Promise<void> {
  version = (await idb.get<number>(STORE_META, VERSION_KEY)) ?? 0;
  const saved = await idb.get<string[]>(STORE_META, PENDING_KEY);
  if (saved) {
    for (const id of saved) pending.add(id);
    dirty = true;
  }
  seen = getState().items;
  onLocalChange(() => {
    const { items } = getState();
    // every edit replaces the title's object, so a different object means a changed title
    for (const id of new Set([...Object.keys(items), ...Object.keys(seen)])) {
      if (items[id] !== seen[id]) pending.add(id);
    }
    seen = items;
    dirty = true;
    savePending();
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => void syncNow(), PUSH_DELAY_MS);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' || dirty) void syncNow();
  });
  window.addEventListener('online', () => void syncNow());
  await syncNow();
}

/** Push pending edits if there are any, otherwise pull. */
export function syncNow(): Promise<void> {
  queue = queue.then(() => (dirty ? push() : pull())).catch(() => {});
  return queue;
}

async function pull(): Promise<void> {
  const res = await request('GET');
  if (!res) return;
  // just { version } when the server is still on the version this device has
  const remote = (await res.json()) as Partial<LibraryDoc> & { version: number };
  if (dirty) return push(); // edited while the pull was in flight: don't clobber it

  const local = getState();
  const hasLocal = Object.keys(local.items).length > 0 || local.dismissed.length > 0;
  if (remote.version === 0 && hasLocal) {
    // Empty server (first sync, or the database was reset): upload what this device has
    await setVersion(0);
    for (const id of Object.keys(local.items)) pending.add(id);
    return push();
  }
  if (remote.items && remote.version !== version) await adopt(remote as LibraryDoc);
}

async function push(): Promise<void> {
  clearTimeout(pushTimer);
  dirty = false;
  inFlight = [...pending];
  pending.clear();
  const { items, dismissed } = getState();
  const res = await request('PUT', {
    baseVersion: version,
    changed: inFlight.flatMap((id) => (items[id] ? [items[id]] : [])),
    removed: inFlight.filter((id) => !items[id]),
    dismissed,
  });
  if (!res) {
    // retried on the next foreground / back-online
    for (const id of inFlight) pending.add(id);
    inFlight = [];
    dirty = true;
    return;
  }
  inFlight = [];
  if (res.status === 409) {
    pending.clear();
    await adopt((await res.json()) as LibraryDoc);
    savePending();
    notify("This library changed on another device, so your last edit wasn't saved.");
    return;
  }
  await setVersion(((await res.json()) as { version: number }).version);
  savePending();
}

function savePending() {
  const ids = [...inFlight, ...pending];
  if (dirty || ids.length) void idb.set(STORE_META, PENDING_KEY, ids);
  else void idb.del(STORE_META, PENDING_KEY);
}

/** Returns the response if it's usable, or null after setting a notice. */
async function request(method: 'GET' | 'PUT', body?: unknown): Promise<Response | null> {
  let res: Response;
  try {
    res = await fetch(method === 'GET' ? `/api/sync?have=${version}` : '/api/sync', {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    notify('Offline. Changes will sync when you reconnect.', true);
    return null;
  }
  if (res.status === 401) {
    notify('Signed out, so changes aren’t syncing.');
    return null;
  }
  if (!res.ok && res.status !== 409) {
    notify(`Sync failed (${res.status}). Will retry.`, true);
    return null;
  }
  if (transientNotice) notify('');
  return res;
}

function notify(message: string, transient = false) {
  transientNotice = transient;
  setSyncNotice(message);
}

async function adopt(remote: LibraryDoc): Promise<void> {
  await replaceLibrary(remote.items, remote.dismissed);
  seen = getState().items;
  await setVersion(remote.version);
}

async function setVersion(v: number): Promise<void> {
  version = v;
  await idb.set(STORE_META, VERSION_KEY, v);
}
