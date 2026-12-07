// ─── Library sync: one JSON document in Upstash Redis, guarded by a version ──
// GET  /api/sync                          -> { version, items }
// PUT  /api/sync { baseVersion, items }   -> { version } | 409 { version, items }
// A PUT only lands if baseVersion matches the stored version, so a stale tab
// can't overwrite newer edits from another device. Requires a signed-in session
// (checked here and in middleware.ts).
import { Redis } from '@upstash/redis';
import { requireSession } from './_lib/session.js';

export interface LibraryDoc {
  version: number;
  items: unknown[];
}

export interface SyncStore {
  read(): Promise<LibraryDoc>;
  /** Writes and returns the new version, or null if baseVersion is stale. */
  write(baseVersion: number, items: unknown[]): Promise<number | null>;
}

const VERSION_KEY = 'afterglow:version';
const ITEMS_KEY = 'afterglow:items';

// Check-and-set in one atomic step on the Redis side
const CAS_SCRIPT = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
if current ~= tonumber(ARGV[1]) then return -1 end
redis.call('SET', KEYS[2], ARGV[2])
redis.call('SET', KEYS[1], current + 1)
return current + 1`;

export function redisStore(redis = Redis.fromEnv({ automaticDeserialization: false })): SyncStore {
  return {
    async read() {
      const [version, items] = await redis.mget<(string | null)[]>(VERSION_KEY, ITEMS_KEY);
      return { version: Number(version ?? 0), items: items ? JSON.parse(items) : [] };
    },
    async write(baseVersion, items) {
      const result = await redis.eval<string[], number>(
        CAS_SCRIPT, [VERSION_KEY, ITEMS_KEY], [String(baseVersion), JSON.stringify(items)],
      );
      return result === -1 ? null : result;
    },
  };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

export async function handleSync(req: Request, store: SyncStore): Promise<Response> {
  if (req.method === 'GET') return json(200, await store.read());

  if (req.method === 'PUT') {
    const body = (await req.json().catch(() => null)) as { baseVersion?: unknown; items?: unknown } | null;
    if (!body || !Number.isInteger(body.baseVersion) || !Array.isArray(body.items)) {
      return json(400, { error: 'Expected { baseVersion: integer, items: array }.' });
    }
    const version = await store.write(body.baseVersion as number, body.items);
    if (version === null) return json(409, await store.read());
    return json(200, { version });
  }

  return json(405, { error: 'Method not allowed.' });
}

let store: SyncStore | undefined;
async function handler(req: Request): Promise<Response> {
  const denied = await requireSession(req);
  if (denied) return denied;
  return handleSync(req, (store ??= redisStore()));
}
export { handler as GET, handler as PUT };
