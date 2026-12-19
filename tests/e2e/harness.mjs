// Headless Chromium against a dev server started here, with /api/sync and /api/tmdb faked,
// so a run never touches the real library or TMDB.
import { chromium } from 'playwright';
import { createServer } from 'vite';

export let BASE = '';
// set E2E_SHOTS to a folder to keep a screenshot of each step that takes one
const SHOTS = process.env.E2E_SHOTS;

export async function startApp() {
  const server = await createServer({ logLevel: 'silent', server: { port: 3111 } });
  await server.listen();
  BASE = server.resolvedUrls.local[0].replace(/\/$/, '');
  return server;
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

const ep = (n, air, name = `Episode ${n}`) => ({ episode_number: n, name, air_date: air, runtime: 45, overview: `Synopsis of ${name}.`, still_path: `/still${n}.jpg`, vote_average: 8.1 });

export const SHOWS = {
  100: {
    id: 100, name: 'Signal Fire', first_air_date: '2026-01-05', overview: 'A lighthouse keeper decodes messages.', poster_path: '/p100.jpg', backdrop_path: '/b100.jpg',
    genres: [{ id: 18, name: 'Drama' }, { id: 9648, name: 'Mystery' }], original_language: 'en', origin_country: ['GB'], status: 'Returning Series',
    next_episode_to_air: { season_number: 2, episode_number: 3, name: 'The Third Light', air_date: '2026-12-26' },
    _seasons: {
      0: { season_number: 0, name: 'Specials', episodes: [ep(1, '2026-06-01', 'Behind the Light')] },
      1: { season_number: 1, name: 'Season 1', episodes: [ep(1, '2026-01-05', 'Pilot'), ep(2, '2026-01-12', 'Static'), ep(3, '2026-01-19', 'Flare')] },
      2: { season_number: 2, name: 'Season 2', episodes: [ep(1, '2026-12-05', 'Return'), ep(2, '2026-12-12', 'Echo'), ep(3, '2026-12-26', 'The Third Light'), ep(4, null, 'Finale')] },
    },
  },
  101: {
    id: 101, name: 'Old Classic', first_air_date: '2001-03-01', overview: 'It ended long ago.', poster_path: '/p101.jpg', backdrop_path: null,
    genres: [{ id: 35, name: 'Comedy' }], original_language: 'en', origin_country: ['US'], status: 'Ended', next_episode_to_air: null,
    _seasons: { 1: { season_number: 1, name: 'Season 1', episodes: [ep(1, '2001-03-01'), ep(2, '2001-03-08')] } },
  },
  102: {
    id: 102, name: 'Future Show', first_air_date: '2027-02-01', overview: 'Not out yet.', poster_path: null, backdrop_path: null,
    genres: [{ id: 18, name: 'Drama' }], original_language: 'en', origin_country: ['US'], status: 'In Production',
    next_episode_to_air: { season_number: 1, episode_number: 1, name: 'Dawn', air_date: '2027-02-01' },
    _seasons: { 1: { season_number: 1, name: 'Season 1', episodes: [ep(1, '2027-02-01', 'Dawn')] } },
  },
  200: {
    id: 200, name: 'Moon Garden', first_air_date: '2024-04-01', overview: 'An anime about a garden on the moon.', poster_path: '/p200.jpg', backdrop_path: '/b200.jpg',
    genres: [{ id: 16, name: 'Animation' }, { id: 10765, name: 'Sci-Fi & Fantasy' }], original_language: 'ja', origin_country: ['JP'], status: 'Ended', next_episode_to_air: null,
    _seasons: { 1: { season_number: 1, name: 'Season 1', episodes: [ep(1, '2024-04-01'), ep(2, '2024-04-08')] } },
  },
};

export const MOVIES = {
  300: { id: 300, title: 'Night Drive', release_date: '2020-09-10', overview: 'A long drive at night.', poster_path: '/p300.jpg', backdrop_path: '/b300.jpg', genres: [{ id: 53, name: 'Thriller' }], original_language: 'en', runtime: 101 },
  301: { id: 301, title: 'Tomorrow Land X', release_date: '2027-05-01', overview: 'Not released.', poster_path: null, backdrop_path: null, genres: [{ id: 878, name: 'Science Fiction' }], original_language: 'en', runtime: null },
};

const showSummary = (s) => ({
  id: s.id, media_type: 'tv', name: s.name, first_air_date: s.first_air_date, poster_path: s.poster_path, overview: s.overview,
  genre_ids: s.genres.map((g) => g.id), original_language: s.original_language, origin_country: s.origin_country, vote_average: 7.9,
});
const movieSummary = (m) => ({
  id: m.id, media_type: 'movie', title: m.title, release_date: m.release_date, poster_path: m.poster_path, overview: m.overview,
  genre_ids: m.genres.map((g) => g.id), original_language: m.original_language, vote_average: 7.2,
});
const filler = (type, from, n) => Array.from({ length: n }, (_, i) => ({
  id: from + i, media_type: type, [type === 'tv' ? 'name' : 'title']: `${type === 'tv' ? 'Show' : 'Film'} ${from + i}`,
  [type === 'tv' ? 'first_air_date' : 'release_date']: '2023-01-01', poster_path: `/f${from + i}.jpg`, overview: 'Filler.', genre_ids: [18], original_language: 'en', vote_average: 7.5,
}));

function tmdb(url, state) {
  const p = url.searchParams.get('path') ?? '';
  state.tmdbCalls.push(p + (url.searchParams.get('query') ? `?${url.searchParams.get('query')}` : ''));
  if (state.tmdbMode === 'fail') return { status: 500, body: { error: 'TMDB is down' } };
  let m;
  if (p === '/search/multi') {
    const q = (url.searchParams.get('query') ?? '').toLowerCase();
    if (q === 'boom') return { status: 500, body: { error: 'Search exploded' } };
    const all = [...Object.values(SHOWS).map(showSummary), ...Object.values(MOVIES).map(movieSummary), { id: 9, media_type: 'person', name: 'Signal Person' }];
    return { body: { results: all.filter((r) => (r.name ?? r.title).toLowerCase().includes(q)) } };
  }
  if ((m = p.match(/^\/tv\/(\d+)\/season\/(\d+)$/))) {
    const s = SHOWS[m[1]]?._seasons[m[2]];
    return s ? { body: s } : { status: 404, body: {} };
  }
  if ((m = p.match(/^\/(tv|movie)\/(\d+)\/recommendations$/))) {
    return { body: { results: m[1] === 'tv' ? filler('tv', 500, 6) : filler('movie', 600, 6) } };
  }
  if ((m = p.match(/^\/tv\/(\d+)$/))) {
    // the filler titles in Explore's rows are addable too
    const s = SHOWS[m[1]] ?? (+m[1] >= 400 ? {
      id: +m[1], name: `Show ${m[1]}`, first_air_date: '2023-01-01', overview: 'Filler.', poster_path: `/f${m[1]}.jpg`, backdrop_path: null,
      genres: [{ id: 18, name: 'Drama' }], original_language: 'en', origin_country: ['US'], status: 'Ended', next_episode_to_air: null,
      _seasons: { 1: { season_number: 1, name: 'Season 1', episodes: [ep(1, '2023-01-01'), ep(2, '2023-01-08')] } },
    } : undefined);
    if (!s) return { status: 404, body: { error: 'Not found' } };
    const { _seasons, ...rest } = s;
    const extra = state.extraEpisodes[m[1]];
    const out = { ...rest, seasons: Object.values(_seasons).map((x) => ({ season_number: x.season_number, name: x.name, episode_count: x.episodes.length + (extra && x.season_number === 1 ? extra : 0) })) };
    for (const part of (url.searchParams.get('append_to_response') ?? '').split(',')) {
      if (part === 'episode_groups') out.episode_groups = { results: [] };
      const sm = part.match(/^season\/(\d+)$/);
      if (sm && _seasons[sm[1]]) {
        const base = _seasons[sm[1]];
        out[part] = extra && sm[1] === '1'
          ? { ...base, episodes: [...base.episodes, ...Array.from({ length: extra }, (_, i) => ep(base.episodes.length + i + 1, '2026-02-01', 'Bonus'))] }
          : base;
      }
    }
    return { body: out };
  }
  if ((m = p.match(/^\/movie\/(\d+)$/))) {
    const mv = MOVIES[m[1]];
    return mv ? { body: mv } : { status: 404, body: { error: 'Not found' } };
  }
  if (p === '/discover/tv') return { body: { results: filler('tv', 400, 8) } };
  if (p === '/discover/movie') return { body: { results: filler('movie', 450, 8) } };
  return { status: 400, body: { error: 'Unsupported TMDB path.' } };
}

export const launch = () => chromium.launch({ headless: true });

/** A fresh browser profile plus a fake server it talks to */
export async function session(browser, seed = {}) {
  const state = {
    version: seed.version ?? 0, items: seed.items ?? [], dismissed: seed.dismissed ?? [],
    syncMode: 'ok', tmdbMode: 'ok', puts: [], gets: 0, fullGets: 0, tmdbCalls: [], extraEpisodes: {}, console: [], pageErrors: [],
  };
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, acceptDownloads: true });
  await ctx.route('**/api/sync*', async (route) => {
    const req = route.request();
    if (state.syncMode === 'offline') return route.abort('internetdisconnected');
    if (state.syncMode === '401') return route.fulfill({ status: 401, json: { error: 'unauthorized' } });
    if (state.syncMode === '500') return route.fulfill({ status: 500, json: { error: 'x' } });
    const doc = () => ({ version: state.version, items: state.items, dismissed: state.dismissed });
    if (req.method() === 'GET') {
      state.gets++;
      const have = new URL(req.url()).searchParams.get('have');
      const unchanged = have !== null && Number(have) === state.version;
      if (!unchanged) state.fullGets++;
      return route.fulfill({ json: unchanged ? { version: state.version } : doc() });
    }
    const body = req.postDataJSON();
    state.puts.push(body);
    if (body.baseVersion !== state.version) return route.fulfill({ status: 409, json: doc() });
    const changed = new Map(body.changed.map((c) => [c.id, c]));
    state.items = [
      ...state.items.filter((i) => !body.removed.includes(i.id)).map((i) => { const c = changed.get(i.id); changed.delete(i.id); return c ?? i; }),
      ...changed.values(),
    ];
    if (body.dismissed) state.dismissed = body.dismissed;
    state.version++;
    return route.fulfill({ json: { version: state.version } });
  });
  await ctx.route('**/api/tmdb?*', async (route) => {
    const r = tmdb(new URL(route.request().url()), state);
    if (state.tmdbDelay) await new Promise((res) => setTimeout(res, state.tmdbDelay));
    return route.fulfill({ status: r.status ?? 200, json: r.body });
  });
  await ctx.route('https://image.tmdb.org/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  const page = await ctx.newPage();
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) state.console.push(`[${m.type()}] ${m.text().slice(0, 400)}`); });
  page.on('pageerror', (e) => state.pageErrors.push(String(e).slice(0, 400)));
  return { ctx, page, state };
}

export const results = [];
export async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (e) {
    results.push({ name, ok: false, err: String(e.message ?? e).split('\n').slice(0, 4).join(' | ') });
    console.log(`FAIL  ${name}\n      ${String(e.message ?? e).split('\n').slice(0, 4).join('\n      ')}`);
  }
}
export function expect(cond, msg) { if (!cond) throw new Error(msg); }
export async function until(fn, msg, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return; await new Promise((r) => setTimeout(r, 50)); }
  throw new Error(`timed out: ${msg}`);
}
export const nav = (page, label) => page.locator('nav').getByRole('button', { name: label }).click();
export const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }) : undefined);
export const serverItem = (state, id) => state.items.find((i) => i.id === id);
