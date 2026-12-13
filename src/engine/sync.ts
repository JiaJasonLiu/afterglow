// ─── Keeps this device's library in step with /api/sync ──────────────────────
// Whole-library sync: pull when the app opens or comes back to the foreground,
// push shortly after each local edit. The server refuses a push built on an old
// version (409); then the server copy wins and the user is told their last edit
// didn't save.

import { idb, STORE_META } from './db.ts';
import { getState, onLocalChange, replaceLibrary, setSyncNotice } from './store.ts';
import type { DismissedTitle, MediaItem } from './types.ts';

const VERSION_KEY = 'syncVersion';
const PUSH_DELAY_MS = 1000;

interface LibraryDoc {
  version: number;
  items: MediaItem[];
  dismissed?: DismissedTitle[];
}

let version = 0;
let dirty = false;
let pushTimer: ReturnType<typeof setTimeout> | undefined;
// Offline / server-error notices clear themselves once a request gets through
let transientNotice = false;
// Pulls and pushes run one at a time, in order
let queue: Promise<void> = Promise.resolve();

export async function startSync(): Promise<void> {
  version = (await idb.get<number>(STORE_META, VERSION_KEY)) ?? 0;
  onLocalChange(() => {
    dirty = true;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => void syncNow(), PUSH_DELAY_MS);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' || dirty) void syncNow();
  });
  window.addEventListener('online', () => void syncNow());
  await syncNow();
}

/** Push pending edits if there are any, otherwise pull. */
export function syncNow(): Promise<void> {
  queue = queue.then(() => (dirty ? push() : pull())).catch(() => {});
  return queue;
}

async function pull(): Promise<void> {
  const res = await request('GET');
  if (!res) return;
  const remote = (await res.json()) as LibraryDoc;
  if (dirty) return push(); // edited while the pull was in flight: don't clobber it

  const local = getState();
  const hasLocal = Object.keys(local.items).length > 0 || local.dismissed.length > 0;
  if (remote.version === 0 && hasLocal) {
    // Empty server (first sync, or the database was reset): upload what this device has
    await setVersion(0);
    return push();
  }
  if (remote.version !== version) await adopt(remote);
}

async function push(): Promise<void> {
  clearTimeout(pushTimer);
  dirty = false;
  const { items, dismissed } = getState();
  const res = await request('PUT', { baseVersion: version, items: Object.values(items), dismissed });
  if (!res) {
    dirty = true; // retried on the next foreground / back-online
    return;
  }
  if (res.status === 409) {
    await adopt((await res.json()) as LibraryDoc);
    notify("This library changed on another device, so your last edit wasn't saved.");
    return;
  }
  await setVersion(((await res.json()) as { version: number }).version);
}

/** Returns the response if it's usable, or null after setting a notice. */
async function request(method: 'GET' | 'PUT', body?: unknown): Promise<Response | null> {
  let res: Response;
  try {
    res = await fetch('/api/sync', {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    notify('Offline. Changes will sync when you reconnect.', true);
    return null;
  }
  if (res.status === 401) {
    notify('Signed out. Reload the page to sign in again.');
    return null;
  }
  if (!res.ok && res.status !== 409) {
    notify(`Sync failed (${res.status}). Will retry.`, true);
    return null;
  }
  if (transientNotice) notify('');
  return res;
}

function notify(message: string, transient = false) {
  transientNotice = transient;
  setSyncNotice(message);
}

async function adopt(remote: LibraryDoc): Promise<void> {
  await replaceLibrary(remote.items, remote.dismissed);
  await setVersion(remote.version);
}

async function setVersion(v: number): Promise<void> {
  version = v;
  await idb.set(STORE_META, VERSION_KEY, v);
}
