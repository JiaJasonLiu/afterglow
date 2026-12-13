// ─── Library sync: one JSON document in Upstash Redis, guarded by a version ──
// GET  /api/sync                                   -> { version, items, dismissed }
// PUT  /api/sync { baseVersion, items, dismissed? } -> { version } | 409 { version, items, dismissed }
// A PUT only lands if baseVersion matches the stored version, so a stale tab
// can't overwrite newer edits from another device. A PUT without `dismissed`
// keeps the stored list, so a tab on an older build can't wipe it. Requires a signed-in session
// (checked here and in middleware.ts).
import { Redis } from '@upstash/redis';
import { requireSession } from './_lib/session.js';

export interface LibraryDoc {
  version: number;
  items: unknown[];
  /** titles hidden from Explore */
  dismissed: unknown[];
}

export interface SyncStore {
  read(): Promise<LibraryDoc>;
  /** Writes and returns the new version, or null if baseVersion is stale. Leaves `dismissed` alone when it's undefined. */
  write(baseVersion: number, items: unknown[], dismissed?: unknown[]): Promise<number | null>;
}

const VERSION_KEY = 'afterglow:version';
const ITEMS_KEY = 'afterglow:items';
const DISMISSED_KEY = 'afterglow:dismissed';

// Check-and-set in one atomic step on the Redis side
const CAS_SCRIPT = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
if current ~= tonumber(ARGV[1]) then return -1 end
redis.call('SET', KEYS[2], ARGV[2])
if ARGV[3] then redis.call('SET', KEYS[3], ARGV[3]) end
redis.call('SET', KEYS[1], current + 1)
return current + 1`;

export function redisStore(redis = Redis.fromEnv({ automaticDeserialization: false })): SyncStore {
  return {
    async read() {
      const [version, items, dismissed] = await redis.mget<(string | null)[]>(VERSION_KEY, ITEMS_KEY, DISMISSED_KEY);
      return {
        version: Number(version ?? 0),
        items: items ? JSON.parse(items) : [],
        dismissed: dismissed ? JSON.parse(dismissed) : [],
      };
    },
    async write(baseVersion, items, dismissed) {
      const args = [String(baseVersion), JSON.stringify(items)];
      if (dismissed) args.push(JSON.stringify(dismissed));
      const result = await redis.eval<string[], number>(CAS_SCRIPT, [VERSION_KEY, ITEMS_KEY, DISMISSED_KEY], args);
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
    const body = (await req.json().catch(() => null)) as { baseVersion?: unknown; items?: unknown; dismissed?: unknown } | null;
    if (
      !body || !Number.isInteger(body.baseVersion) || !Array.isArray(body.items) ||
      (body.dismissed !== undefined && !Array.isArray(body.dismissed))
    ) {
      return json(400, { error: 'Expected { baseVersion: integer, items: array, dismissed?: array }.' });
    }
    const version = await store.write(body.baseVersion as number, body.items, body.dismissed as unknown[] | undefined);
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
