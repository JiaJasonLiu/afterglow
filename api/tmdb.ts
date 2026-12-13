// ─── TMDB proxy: the key lives in TMDB_API_KEY and never reaches the browser ──
// Usage: GET /api/tmdb?path=/search/multi&query=frieren
// Accepts a v3 api_key (32-char hex) or a v4 read token (JWT starting with "ey").
// Requires a signed-in session (checked here and in middleware.ts).
import { requireSession } from './_lib/session.js';

const BASE = 'https://api.themoviedb.org/3';
// Only the endpoints Afterglow calls, so this can't be used as a general TMDB relay
const ALLOWED = /^\/(search\/multi|discover\/(tv|movie)|movie\/\d+(\/recommendations)?|tv\/\d+(\/season\/\d+|\/recommendations)?|tv\/episode_group\/[0-9a-f]{24})$/;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export async function GET(req: Request): Promise<Response> {
  const denied = await requireSession(req);
  if (denied) return denied;

  const apiKey = process.env.TMDB_API_KEY;
  if (!apiKey) return json(500, { error: 'Server not configured: set TMDB_API_KEY.' });

  const incoming = new URL(req.url).searchParams;
  const path = incoming.get('path') ?? '';
  if (!ALLOWED.test(path)) return json(400, { error: 'Unsupported TMDB path.' });

  const url = new URL(BASE + path);
  for (const [k, v] of incoming) if (k !== 'path') url.searchParams.set(k, v);
  const isV4 = apiKey.startsWith('ey');
  if (!isV4) url.searchParams.set('api_key', apiKey);

  const started = performance.now();
  const res = await fetch(url, { headers: isV4 ? { Authorization: `Bearer ${apiKey}` } : undefined });
  if (res.status === 401) return json(502, { error: 'TMDB rejected the server API key. Check TMDB_API_KEY in Vercel.' });
  return new Response(res.body, {
    status: res.status,
    headers: {
      'content-type': res.headers.get('content-type') ?? 'application/json',
      // shows in the browser's network panel how much of a request was TMDB itself
      'server-timing': `tmdb;dur=${Math.round(performance.now() - started)}`,
    },
  });
}
