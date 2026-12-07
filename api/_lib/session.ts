// ─── Session cookie: shared by middleware.ts and every API function ─────────
// The leading underscore keeps Vercel from turning this folder into a route.
// Env: APP_PASSWORD (what you type), SESSION_SECRET (long random string, signs cookies).

export const COOKIE = 'ag_session';
const SESSION_DAYS = 180;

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

export async function passwordMatches(given: string, expected: string): Promise<boolean> {
  // Hash both so the comparison is fixed-length and doesn't leak the password length
  const [a, b] = await Promise.all([given, expected].map(async (s) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))));
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export function readCookie(req: Request, name = COOKIE): string | undefined {
  const header = req.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return undefined;
}

export function sessionCookie(token: string): string {
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86_400}`;
}

export const clearedSessionCookie = `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export function seeOther(to: string, cookie?: string): Response {
  const headers = new Headers({ location: to, 'cache-control': 'no-store' });
  if (cookie) headers.set('set-cookie', cookie);
  return new Response(null, { status: 303, headers });
}

export const notConfigured = (names: string) =>
  new Response(`Server not configured: set ${names}.`, { status: 500 });

/**
 * For API functions: null when the request carries a valid session, otherwise
 * the response to send. Repeats the middleware's check so an API route stays
 * locked even if the middleware is ever skipped for it.
 */
export async function requireSession(req: Request): Promise<Response | null> {
  const secret = process.env.SESSION_SECRET;
  if (!secret) return notConfigured('SESSION_SECRET');
  if (await isValidSession(readCookie(req), secret)) return null;
  return new Response(JSON.stringify({ error: 'unauthorized' }), {
    status: 401,
    headers: { 'content-type': 'application/json' },
  });
}
