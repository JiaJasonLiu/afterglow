// ─── POST /api/login: checks the password from the login form, sets the session ─
// Lives in a function, not the middleware, because middleware doesn't reliably
// receive request bodies (vercel dev drops them).
import { createSession, notConfigured, passwordMatches, seeOther, sessionCookie } from './_lib/session.js';

export async function POST(req: Request): Promise<Response> {
  const password = process.env.APP_PASSWORD;
  const secret = process.env.SESSION_SECRET;
  if (!password || !secret) return notConfigured('APP_PASSWORD and SESSION_SECRET');

  const form = await req.formData().catch(() => null);
  const given = String(form?.get('password') ?? '');
  if (!given || !(await passwordMatches(given, password))) return seeOther('/login?error=1');

  return seeOther('/', sessionCookie(await createSession(secret)));
}
