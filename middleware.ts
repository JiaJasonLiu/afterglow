// ─── Single-password gate for the whole deployment (Vercel Routing Middleware) ─
// Env: APP_PASSWORD (what you type), SESSION_SECRET (long random string, signs cookies).
import { next } from '@vercel/functions/middleware';

const COOKIE = 'ag_session';
const SESSION_DAYS = 180;
// Home-screen installs fetch these without cookies, and they hold nothing private
const PUBLIC_PATHS = /^\/(icon-[\w-]+\.png|manifest\.webmanifest|favicon\.ico)$/;

const enc = new TextEncoder();

function b64url(buf: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string): Uint8Array | null {
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function createSession(secret: string, now = Date.now()): Promise<string> {
  const exp = String(now + SESSION_DAYS * 86_400_000);
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(exp));
  return `${exp}.${b64url(sig)}`;
}

export async function isValidSession(token: string | undefined, secret: string, now = Date.now()): Promise<boolean> {
  if (!token) return false;
  const [exp, sig] = token.split('.');
  const sigBytes = sig ? fromB64url(sig) : null;
  if (!exp || !sigBytes || !(Number(exp) > now)) return false;
  return crypto.subtle.verify('HMAC', await hmacKey(secret), sigBytes, enc.encode(exp));
}

async function passwordMatches(given: string, expected: string): Promise<boolean> {
  // Hash both so the comparison is fixed-length and doesn't leak the password length
  const [a, b] = await Promise.all([given, expected].map(async (s) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))));
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return undefined;
}

function loginPage(error = false): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#0F0D13">
<title>Afterglow · Sign in</title>
<style>
  body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#0F0D13;color:#EDE8F5;font-family:system-ui,sans-serif}
  form{display:flex;flex-direction:column;gap:12px;width:min(320px,85vw)}
  h1{margin:0 0 8px;font-weight:600;font-size:1.5rem}
  input,button{font:inherit;padding:12px 14px;border-radius:12px;border:1px solid #2A2433}
  input{background:#1A1620;color:inherit}
  button{background:#C77AFF;color:#0F0D13;border:0;font-weight:600}
  p{margin:0;color:#FF6B7A;font-size:.9rem}
</style></head><body>
<form method="post" action="/login">
  <h1>Afterglow</h1>
  <input type="password" name="password" placeholder="Password" autocomplete="current-password" autofocus required>
  ${error ? '<p>Wrong password.</p>' : ''}
  <button type="submit">Sign in</button>
</form></body></html>`;
  return new Response(html, {
    status: error ? 401 : 200,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function redirect(to: string, cookie?: string): Response {
  const headers = new Headers({ location: to, 'cache-control': 'no-store' });
  if (cookie) headers.set('set-cookie', cookie);
  return new Response(null, { status: 303, headers });
}

export default async function middleware(req: Request): Promise<Response> {
  const { pathname } = new URL(req.url);
  if (PUBLIC_PATHS.test(pathname)) return next();

  const password = process.env.APP_PASSWORD;
  const secret = process.env.SESSION_SECRET;
  if (!password || !secret) {
    return new Response('Server not configured: set APP_PASSWORD and SESSION_SECRET.', { status: 500 });
  }

  if (pathname === '/login') {
    if (req.method !== 'POST') return loginPage();
    const form = await req.formData();
    if (!(await passwordMatches(String(form.get('password') ?? ''), password))) return loginPage(true);
    const token = await createSession(secret);
    return redirect('/', `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86_400}`);
  }

  if (pathname === '/logout') {
    return redirect('/login', `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
  }

  if (await isValidSession(readCookie(req, COOKIE), secret)) return next();

  if (pathname.startsWith('/api/')) {
    return new Response(JSON.stringify({ error: 'unauthorized' }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    });
  }
  return redirect('/login');
}
