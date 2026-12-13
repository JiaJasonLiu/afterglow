// ─── Afterglow store (pure TS, framework-free) ───────────────────────────────
// Single source of truth. React talks to this exclusively through useStore.

import { idb, STORE_LIBRARY, STORE_META, STORE_POSTERS } from './db.ts';
import { fetchAiring, fetchFullItem, fetchPosterBlob, type SearchResult } from './tmdb.ts';
import {
  epKey,
  nextEpisode,
  totalCount,
  watchedCount,
  type AppState,
  type CheckIn,
  type EmotionId,
  type MediaItem,
  type SeasonInfo,
  type WatchStatus,
} from './types.ts';

type Listener = () => void;

let state: AppState = { ready: false, items: {}, posterUrls: {}, syncNotice: '' };
const listeners = new Set<Listener>();

export function getState(): AppState {
  return state;
}

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function setState(patch: Partial<AppState>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}

// Sync (sync.ts) subscribes here to hear about edits made on this device
let localChangeListener: (() => void) | null = null;
export function onLocalChange(fn: () => void) {
  localChangeListener = fn;
}

function putItem(item: MediaItem) {
  setState({ items: { ...state.items, [item.id]: item } });
  void idb.set(STORE_LIBRARY, item.id, item);
  localChangeListener?.();
}

function cachePoster(id: string, posterPath: string) {
  void fetchPosterBlob(posterPath).then((blob) => {
    if (!blob) return;
    void idb.set(STORE_POSTERS, id, blob);
    setState({ posterUrls: { ...state.posterUrls, [id]: URL.createObjectURL(blob) } });
  });
}

/** Replace the whole library with the synced copy. Not a local edit, so it doesn't trigger a push. */
export async function replaceLibrary(items: MediaItem[]): Promise<void> {
  const map: Record<string, MediaItem> = {};
  for (const it of items) map[it.id] = it;

  const posterUrls = { ...state.posterUrls };
  for (const id of Object.keys(posterUrls)) {
    if (map[id]) continue;
    URL.revokeObjectURL(posterUrls[id]);
    delete posterUrls[id];
    void idb.del(STORE_POSTERS, id);
  }
  setState({ items: map, posterUrls });

  await idb.clear(STORE_LIBRARY);
  await Promise.all(items.map((it) => idb.set(STORE_LIBRARY, it.id, it)));
  for (const it of items) if (it.posterPath && !posterUrls[it.id]) cachePoster(it.id, it.posterPath);
}

export function setSyncNotice(syncNotice: string) {
  setState({ syncNotice });
}

// ─── Boot ────────────────────────────────────────────────────────────────────

export async function init(): Promise<void> {
  const items = await idb.getAll<MediaItem>(STORE_LIBRARY);
  // the TMDB key now lives on the server; drop any copy older versions stored here
  void idb.del(STORE_META, 'tmdbApiKey');
  const map: Record<string, MediaItem> = {};
  for (const it of items) map[it.id] = it;

  // hydrate cached poster blobs into object URLs
  const posterUrls: Record<string, string> = {};
  await Promise.all(
    items.map(async (it) => {
      const blob = await idb.get<Blob>(STORE_POSTERS, it.id);
      if (blob) posterUrls[it.id] = URL.createObjectURL(blob);
    }),
  );

  setState({ ready: true, items: map, posterUrls });
}

// ─── Library actions ─────────────────────────────────────────────────────────

export function hasItem(type: string, tmdbId: number): boolean {
  return Boolean(state.items[`${type}-${tmdbId}`]);
}

/** Add from a search result: fetch full details + cache poster. */
export async function addFromSearch(result: SearchResult): Promise<MediaItem> {
  return addItem(await fetchFullItem(result.type, result.tmdbId));
}

export function addItem(full: Awaited<ReturnType<typeof fetchFullItem>>): MediaItem {
  const item: MediaItem = {
    ...full,
    status: 'plan',
    rating: 0,
    note: '',
    addedAt: Date.now(),
  };
  putItem(item);

  if (item.posterPath) cachePoster(item.id, item.posterPath);
  return item;
}

export function removeItem(id: string) {
  const items = { ...state.items };
  delete items[id];
  const posterUrls = { ...state.posterUrls };
  if (posterUrls[id]) {
    URL.revokeObjectURL(posterUrls[id]);
    delete posterUrls[id];
  }
  setState({ items, posterUrls });
  void idb.del(STORE_LIBRARY, id);
  void idb.del(STORE_POSTERS, id);
  localChangeListener?.();
}

export function setStatus(id: string, status: WatchStatus) {
  const item = state.items[id];
  if (!item) return;
  putItem({ ...item, status });
}

export function setRating(id: string, rating: number) {
  const item = state.items[id];
  if (!item) return;
  putItem({ ...item, rating });
}

export function setEmotion(id: string, emotion: EmotionId | undefined) {
  const item = state.items[id];
  if (!item) return;
  putItem({ ...item, emotion });
}

export function setNote(id: string, note: string) {
  const item = state.items[id];
  if (!item) return;
  putItem({ ...item, note });
}

// ─── Episode check-ins ───────────────────────────────────────────────────────

function withAutoStatus(item: MediaItem): MediaItem {
  const done = watchedCount(item);
  const total = totalCount(item);
  if (total > 0 && done >= total) return { ...item, status: 'completed' };
  if (done > 0 && (item.status === 'plan' || item.status === 'onhold')) return { ...item, status: 'watching' };
  return item;
}

export function toggleEpisode(id: string, season: number, episode: number): boolean {
  const item = state.items[id];
  if (!item || item.type !== 'tv') return false;
  const key = epKey(season, episode);
  const watched = { ...(item.watched ?? {}) };
  const nowWatched = !watched[key];
  if (nowWatched) watched[key] = { at: Date.now() };
  else delete watched[key];
  putItem(withAutoStatus({ ...item, watched }));
  return nowWatched;
}

/** Check in the next unwatched episode. Returns what was checked in, or null. */
export function checkInNext(id: string): { season: number; episode: number; name: string } | null {
  const item = state.items[id];
  if (!item || item.type !== 'tv') return null;
  const next = nextEpisode(item);
  if (!next) return null;
  const watched = { ...(item.watched ?? {}), [epKey(next.season, next.ep.n)]: { at: Date.now() } };
  putItem(withAutoStatus({ ...item, watched }));
  return { season: next.season, episode: next.ep.n, name: next.ep.name };
}

export function setEpisodeEmotion(id: string, season: number, episode: number, emotion: EmotionId) {
  const item = state.items[id];
  if (!item || item.type !== 'tv') return;
  const key = epKey(season, episode);
  const existing = item.watched?.[key];
  if (!existing) return;
  putItem({ ...item, watched: { ...item.watched, [key]: { ...existing, emotion } } });
}

export function markSeason(id: string, season: number, asWatched: boolean) {
  const item = state.items[id];
  if (!item || item.type !== 'tv' || !item.seasons) return;
  const s = item.seasons.find((x) => x.n === season);
  if (!s) return;
  const watched = { ...(item.watched ?? {}) };
  for (const ep of s.episodes) {
    const key = epKey(season, ep.n);
    if (asWatched && !watched[key]) watched[key] = { at: Date.now() };
    if (!asWatched) delete watched[key];
  }
  putItem(withAutoStatus({ ...item, watched }));
}

export function markWatched(id: string, eps: { season: number; episode: number }[]) {
  const item = state.items[id];
  if (!item || item.type !== 'tv') return;
  const watched = { ...(item.watched ?? {}) };
  const at = Date.now();
  for (const { season, episode } of eps) {
    const key = epKey(season, episode);
    if (!watched[key]) watched[key] = { at };
  }
  putItem(withAutoStatus({ ...item, watched }));
}

// ─── Movies ──────────────────────────────────────────────────────────────────

export function toggleMovieWatched(id: string): boolean {
  const item = state.items[id];
  if (!item || item.type !== 'movie') return false;
  const nowWatched = !item.watchedAt;
  putItem({
    ...item,
    watchedAt: nowWatched ? Date.now() : undefined,
    status: nowWatched ? 'completed' : 'plan',
  });
  return nowWatched;
}

// ─── Refresh: pull new episodes/metadata without losing your history ────────

/** Each episode's key by its TMDB position, so progress survives an episode group renumbering it */
function keysByTmdbPosition(seasons: SeasonInfo[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of seasons) {
    for (const ep of s.episodes) out.set(epKey(ep.tmdb?.s ?? s.n, ep.tmdb?.e ?? ep.n), epKey(s.n, ep.n));
  }
  return out;
}

function rekeyWatched(existing: MediaItem, freshSeasons: SeasonInfo[]): MediaItem['watched'] {
  if (!existing.watched) return existing.watched;
  const oldToTmdb = new Map([...keysByTmdbPosition(existing.seasons ?? [])].map(([tmdb, key]) => [key, tmdb]));
  const tmdbToNew = keysByTmdbPosition(freshSeasons);
  const out: Record<string, CheckIn> = {};
  for (const [key, checkIn] of Object.entries(existing.watched)) {
    out[tmdbToNew.get(oldToTmdb.get(key) ?? key) ?? key] = checkIn;
  }
  return out;
}

/** Pure merge: fresh TMDB data over an existing item, preserving user state. */
export function mergeRefresh(
  existing: MediaItem,
  fresh: Omit<MediaItem, 'status' | 'rating' | 'note' | 'addedAt'>,
): { item: MediaItem; newEpisodes: number } {
  const before = totalCount(existing);
  let item: MediaItem = {
    ...existing,
    title: fresh.title,
    year: fresh.year ?? existing.year,
    overview: fresh.overview || existing.overview,
    genres: fresh.genres.length ? fresh.genres : existing.genres,
    posterPath: fresh.posterPath ?? existing.posterPath,
    backdropPath: fresh.backdropPath ?? existing.backdropPath,
    isAnime: fresh.isAnime,
    seasons: fresh.seasons ?? existing.seasons,
    runtime: fresh.runtime ?? existing.runtime,
    airing: fresh.airing ?? existing.airing,
    watched: fresh.seasons ? rekeyWatched(existing, fresh.seasons) : existing.watched,
  };
  const newEpisodes = Math.max(0, totalCount(item) - before);
  // a completed show with fresh unwatched episodes goes back to Watching
  if (newEpisodes > 0 && item.status === 'completed') item = { ...item, status: 'watching' };
  return { item, newEpisodes };
}

/** Refetch a title from TMDB and merge. Returns the number of new episodes. */
export async function refreshItem(id: string): Promise<number> {
  const existing = state.items[id];
  if (!existing) return 0;
  const fresh = await fetchFullItem(existing.type, existing.tmdbId);
  const { item, newEpisodes } = mergeRefresh(existing, fresh);
  putItem(item);

  // re-cache poster if the artwork changed or we never got the blob
  if (item.posterPath && (item.posterPath !== existing.posterPath || !state.posterUrls[id])) {
    cachePoster(id, item.posterPath);
  }
  return newEpisodes;
}

// ─── Airing check for the schedule ──────────────────────────────────────────

// Checked this session; deliberately not persisted, so every app open rechecks once
const airingChecked = new Set<string>();
// Leaving and reopening the schedule mid-check shares the request already in flight
const airingInFlight = new Map<string, Promise<void>>();

/** Fetch a show's next episode, saving only if it changed (each save syncs the whole library). */
export function refreshAiring(id: string): Promise<void> {
  const existing = state.items[id];
  if (!existing || existing.type !== 'tv' || airingChecked.has(id)) return Promise.resolve();
  const running = airingInFlight.get(id);
  if (running) return running;
  const check = fetchAiring(existing.tmdbId)
    .then((airing) => {
      airingChecked.add(id);
      const current = state.items[id];
      if (!current || JSON.stringify(current.airing) === JSON.stringify(airing)) return;
      putItem({ ...current, airing });
    })
    .finally(() => airingInFlight.delete(id));
  airingInFlight.set(id, check);
  return check;
}

// ─── Export / import ─────────────────────────────────────────────────────────

export function exportJson(): string {
  return JSON.stringify(
    { app: 'afterglow', version: 1, exportedAt: new Date().toISOString(), items: Object.values(state.items) },
    null,
    2,
  );
}

export async function importJson(json: string): Promise<number> {
  const data = JSON.parse(json) as { app?: string; items?: MediaItem[] };
  if (data.app !== 'afterglow' || !Array.isArray(data.items)) {
    throw new Error('Not an Afterglow export file.');
  }
  for (const item of data.items) {
    putItem(item);
    if (item.posterPath && !state.posterUrls[item.id]) cachePoster(item.id, item.posterPath);
  }
  return data.items.length;
}

export async function clearAll(): Promise<void> {
  for (const url of Object.values(state.posterUrls)) URL.revokeObjectURL(url);
  await Promise.all([idb.clear(STORE_LIBRARY), idb.clear(STORE_POSTERS)]);
  setState({ items: {}, posterUrls: {} });
  localChangeListener?.();
}
