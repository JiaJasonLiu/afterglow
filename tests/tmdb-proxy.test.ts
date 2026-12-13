// TMDB proxy (api/tmdb.ts) — upstream fetch is stubbed, no network.
import assert from 'node:assert/strict';
import { GET } from '../api/tmdb.ts';
import { COOKIE, createSession } from '../api/_lib/session.ts';

let lastUrl = '';
let lastInit: RequestInit | undefined;
let upstreamStatus = 200;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  lastUrl = String(input);
  lastInit = init;
  return new Response(JSON.stringify({ ok: true }), {
    status: upstreamStatus,
    headers: { 'content-type': 'application/json' },
  });
}) as typeof fetch;

process.env.SESSION_SECRET = 'test-secret';
const cookie = `${COOKIE}=${await createSession('test-secret')}`;
const call = (qs: string, headers: HeadersInit = { cookie }) =>
  GET(new Request(`https://afterglow.test/api/tmdb?${qs}`, { headers }));

// no session: refused before TMDB is ever called, even if middleware was skipped
lastUrl = '';
assert.equal((await call('path=/movie/1', {})).status, 401);
assert.equal(lastUrl, '');

// missing key fails closed
delete process.env.TMDB_API_KEY;
assert.equal((await call('path=/movie/1')).status, 500);

// v3 key goes in the query string, other params pass through, `path` doesn't leak upstream
process.env.TMDB_API_KEY = 'abc123';
let res = await call('path=/search/multi&query=frieren&include_adult=false');
assert.equal(res.status, 200);
const u = new URL(lastUrl);
assert.equal(u.pathname, '/3/search/multi');
assert.equal(u.searchParams.get('api_key'), 'abc123');
assert.equal(u.searchParams.get('query'), 'frieren');
assert.equal(u.searchParams.get('path'), null);
assert.deepEqual(await res.json(), { ok: true });
assert.match(res.headers.get('server-timing') ?? '', /^tmdb;dur=\d+$/);

// v4 token goes in a Bearer header, never the URL
process.env.TMDB_API_KEY = 'eyJtoken';
await call('path=/tv/42/season/3');
assert.equal(new URL(lastUrl).searchParams.get('api_key'), null);
assert.equal((await call('path=/tv/42&append_to_response=season%2F0%2Cseason%2F1')).status, 200);
assert.equal(new URL(lastUrl).searchParams.get('append_to_response'), 'season/0,season/1');
assert.deepEqual(lastInit?.headers, { Authorization: 'Bearer eyJtoken' });
assert.equal((await call('path=/tv/episode_group/6ac230bc8528f5c94746ac93')).status, 200);
for (const ok of ['/discover/tv', '/discover/movie', '/tv/42/recommendations', '/movie/7/recommendations']) {
  assert.equal((await call(`path=${encodeURIComponent(ok)}`)).status, 200, ok);
}

// only the endpoints the app uses
for (const bad of ['/account', '/movie/1/../../account', '/tv/abc', '', '/person/1', '/tv/1/episode/2', '/tv/1/season/1/episode/7', '/tv/episode_group/../account', '/tv/episode_group/xyz', '/discover/person', '/tv/1/similar', '/trending/tv/week']) {
  assert.equal((await call(`path=${encodeURIComponent(bad)}`)).status, 400, bad);
}

// TMDB rejecting the key surfaces as a server config error, not the browser's 401 (which means signed out)
upstreamStatus = 401;
res = await call('path=/movie/1');
assert.equal(res.status, 502);
assert.match((await res.json()).error, /TMDB_API_KEY/);

console.log('✓ tmdb proxy tests passed');
