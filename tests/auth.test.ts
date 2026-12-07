// Password gate (middleware.ts) — driven with real Request objects, no server.
import assert from 'node:assert/strict';
import middleware, { createSession, isValidSession } from '../middleware.ts';

process.env.APP_PASSWORD = 'correct horse';
process.env.SESSION_SECRET = 'test-secret';

const BASE = 'https://afterglow.test';
const passed = (res: Response) => res.headers.get('x-middleware-next') === '1';
const get = (path: string, cookie?: string) =>
  middleware(new Request(BASE + path, { headers: cookie ? { cookie } : {} }));
const login = (password: string) =>
  middleware(new Request(BASE + '/login', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ password }),
  }));

// no cookie: pages redirect to login, API gets 401, install assets stay public
let res = await get('/');
assert.equal(res.status, 303);
assert.equal(res.headers.get('location'), '/login');
res = await get('/api/sync');
assert.equal(res.status, 401);
assert.ok(passed(await get('/icon-192.png')));
assert.ok(passed(await get('/manifest.webmanifest')));
assert.equal((await get('/login')).status, 200);

// wrong password: 401, no cookie
res = await login('nope');
assert.equal(res.status, 401);
assert.equal(res.headers.get('set-cookie'), null);

// right password: long-lived httpOnly cookie that unlocks everything
res = await login('correct horse');
assert.equal(res.status, 303);
const setCookie = res.headers.get('set-cookie')!;
assert.match(setCookie, /HttpOnly/);
assert.match(setCookie, /Secure/);
assert.match(setCookie, /Max-Age=15552000/);
const cookie = setCookie.split(';')[0];
assert.ok(passed(await get('/', cookie)));
assert.ok(passed(await get('/api/sync', cookie)));

// tampered, expired, or signed with another secret: rejected
const token = cookie.split('=')[1];
const [exp, sig] = token.split('.');
assert.equal(await isValidSession(`${Number(exp) + 1}.${sig}`, 'test-secret'), false);
assert.equal(await isValidSession(token, 'other-secret'), false);
assert.equal(await isValidSession(await createSession('test-secret', 0), 'test-secret'), false);
assert.equal(await isValidSession('garbage', 'test-secret'), false);
assert.equal((await get('/', 'ag_session=garbage')).status, 303);

// logout clears the cookie
res = await get('/logout', cookie);
assert.match(res.headers.get('set-cookie')!, /Max-Age=0/);

// missing env fails closed
delete process.env.SESSION_SECRET;
assert.equal((await get('/', cookie)).status, 500);

console.log('✓ auth middleware tests passed');
