// TMDB proxy (api/tmdb.ts) — upstream fetch is stubbed, no network.
import assert from 'node:assert/strict';
import { GET } from '../api/tmdb.ts';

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

const call = (qs: string) => GET(new Request(`https://afterglow.test/api/tmdb?${qs}`));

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

// v4 token goes in a Bearer header, never the URL
process.env.TMDB_API_KEY = 'eyJtoken';
await call('path=/tv/42/season/3');
assert.equal(new URL(lastUrl).searchParams.get('api_key'), null);
assert.deepEqual(lastInit?.headers, { Authorization: 'Bearer eyJtoken' });

// only the endpoints the app uses
for (const bad of ['/account', '/movie/1/../../account', '/tv/abc', '', '/person/1']) {
  assert.equal((await call(`path=${encodeURIComponent(bad)}`)).status, 400, bad);
}

// TMDB rejecting the key surfaces as a server config error, not the browser's 401 (which means signed out)
upstreamStatus = 401;
res = await call('path=/movie/1');
assert.equal(res.status, 502);
assert.match((await res.json()).error, /TMDB_API_KEY/);

console.log('✓ tmdb proxy tests passed');
