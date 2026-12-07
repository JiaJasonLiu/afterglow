// ─── Single-password gate for the whole deployment (Vercel Routing Middleware) ─
// Only reads cookies: the password itself is checked by api/login.ts, because
// middleware doesn't reliably receive request bodies.
import { next } from '@vercel/functions/middleware';
import { clearedSessionCookie, isValidSession, notConfigured, readCookie, seeOther } from './api/_lib/session.js';

// Home-screen installs fetch these without cookies, and they hold nothing private.
// /api/login is how you get a cookie in the first place.
const PUBLIC_PATHS = /^\/(icon-[\w-]+\.png|manifest\.webmanifest|favicon\.ico|api\/login)$/;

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
<form method="post" action="/api/login">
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

export default async function middleware(req: Request): Promise<Response> {
  const { pathname, searchParams } = new URL(req.url);
  if (PUBLIC_PATHS.test(pathname)) return next();

  const secret = process.env.SESSION_SECRET;
  if (!secret) return notConfigured('SESSION_SECRET');

  if (pathname === '/login') return loginPage(searchParams.has('error'));
  if (pathname === '/logout') return seeOther('/login', clearedSessionCookie);

  if (await isValidSession(readCookie(req), secret)) return next();

  if (pathname.startsWith('/api/')) {
    return new Response(JSON.stringify({ error: 'unauthorized' }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    });
  }
  return seeOther('/login');
}
