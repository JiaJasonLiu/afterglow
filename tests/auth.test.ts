// Password gate: middleware.ts (cookie check) + api/login.ts (password check),
// driven with real Request objects, no server.
import assert from 'node:assert/strict';
import middleware from '../middleware.ts';
import { POST as login } from '../api/login.ts';
import { createSession, isValidSession, requireSession } from '../api/_lib/session.ts';

process.env.APP_PASSWORD = 'correct horse';
process.env.SESSION_SECRET = 'test-secret';

const BASE = 'https://afterglow.test';
const passed = (res: Response) => res.headers.get('x-middleware-next') === '1';
const get = (path: string, cookie?: string) =>
  middleware(new Request(BASE + path, { headers: cookie ? { cookie } : {} }));
const submit = (password: string) =>
  login(new Request(BASE + '/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ password }),
  }));

// no cookie: pages redirect to login, API gets 401; install assets and the login endpoint stay public
let res = await get('/');
assert.equal(res.status, 303);
assert.equal(res.headers.get('location'), '/login');
assert.equal((await get('/api/sync')).status, 401);
assert.ok(passed(await get('/icon-192.png')));
assert.ok(passed(await get('/manifest.webmanifest')));
assert.ok(passed(await get('/api/login')));
assert.ok(!passed(await get('/api/loginx')));

// login page posts to the function; ?error=1 shows the message
res = await get('/login');
assert.equal(res.status, 200);
assert.match(await res.text(), /action="\/api\/login"/);
assert.match(await (await get('/login?error=1')).text(), /Wrong password/);

// wrong or missing password: back to the form, no cookie
for (const bad of ['nope', '']) {
  res = await submit(bad);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/login?error=1');
  assert.equal(res.headers.get('set-cookie'), null);
}
res = await login(new Request(BASE + '/api/login', { method: 'POST' }));
assert.equal(res.headers.get('location'), '/login?error=1');

// right password: long-lived httpOnly cookie that unlocks pages and the API
res = await submit('correct horse');
assert.equal(res.status, 303);
assert.equal(res.headers.get('location'), '/');
const setCookie = res.headers.get('set-cookie')!;
assert.match(setCookie, /HttpOnly/);
assert.match(setCookie, /Secure/);
assert.match(setCookie, /Max-Age=15552000/);
const cookie = setCookie.split(';')[0];
assert.ok(passed(await get('/', cookie)));
assert.ok(passed(await get('/api/sync', cookie)));
assert.equal(await requireSession(new Request(BASE + '/api/sync', { headers: { cookie } })), null);
assert.equal((await requireSession(new Request(BASE + '/api/sync')))!.status, 401);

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
delete process.env.APP_PASSWORD;
assert.equal((await submit('correct horse')).status, 500);
delete process.env.SESSION_SECRET;
assert.equal((await get('/', cookie)).status, 500);
assert.equal((await requireSession(new Request(BASE, { headers: { cookie } })))!.status, 500);

console.log('✓ auth tests passed');
