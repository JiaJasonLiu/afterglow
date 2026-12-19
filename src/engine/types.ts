// ─── Afterglow engine types (pure TS, no React) ─────────────────────────────

export type MediaType = 'tv' | 'movie';

export type WatchStatus = 'watching' | 'completed' | 'plan' | 'onhold' | 'dropped';

export type EmotionId = 'loved' | 'fun' | 'moved' | 'mindblown' | 'meh' | 'angry';

export interface EmotionDef {
  id: EmotionId;
  emoji: string;
  label: string;
  /** hex used for glow tints + stat bars */
  color: string;
}

export const EMOTIONS: EmotionDef[] = [
  { id: 'loved', emoji: '😍', label: 'Loved it', color: '#FF6B7A' },
  { id: 'fun', emoji: '😂', label: 'So fun', color: '#FFB454' },
  { id: 'moved', emoji: '😢', label: 'Hit me', color: '#7AA5FF' },
  { id: 'mindblown', emoji: '🤯', label: 'Mind-blown', color: '#C77AFF' },
  { id: 'meh', emoji: '😐', label: 'Meh', color: '#9C93A8' },
  { id: 'angry', emoji: '😤', label: 'Frustrating', color: '#FF8A5C' },
];

export const emotionById = (id: EmotionId): EmotionDef =>
  EMOTIONS.find((e) => e.id === id) ?? EMOTIONS[4];

export interface EpisodeInfo {
  /** episode number within its season */
  n: number;
  name: string;
  airDate?: string;
  runtime?: number; // minutes
  /** where TMDB itself files it, when a seasons episode group renumbered it */
  tmdb?: { s: number; e: number };
}

export interface SeasonInfo {
  /** TMDB season number (0 = specials) */
  n: number;
  name: string;
  episodes: EpisodeInfo[];
}

export interface CheckIn {
  at: number; // epoch ms
  emotion?: EmotionId;
}

export interface NextAiring {
  season: number;
  episode: number;
  name: string;
  airDate: string; // YYYY-MM-DD
}

export interface AiringInfo {
  /** TMDB show status, e.g. "Returning Series", "Ended", "Canceled" */
  status: string;
  next?: NextAiring;
}

export interface MediaItem {
  /** internal id: `${type}-${tmdbId}` */
  id: string;
  tmdbId: number;
  type: MediaType;
  isAnime: boolean;
  title: string;
  year?: string;
  overview: string;
  genres: string[];
  posterPath?: string; // TMDB path, fallback if no cached blob
  backdropPath?: string;
  status: WatchStatus;
  rating: number; // 0–5 in 0.5 steps, 0 = unrated
  emotion?: EmotionId; // overall feeling
  note: string; // free-form "how I feel about it"
  addedAt: number;
  // tv only
  seasons?: SeasonInfo[];
  /** key `s{season}e{episode}` -> check-in */
  watched?: Record<string, CheckIn>;
  airing?: AiringInfo;
  // movie only
  runtime?: number; // minutes
  releaseDate?: string; // YYYY-MM-DD
  watchedAt?: number; // epoch ms, undefined = not watched yet
}

/** A title marked "not interested" in Explore, kept so it can be brought back */
export interface DismissedTitle {
  /** `${type}-${tmdbId}`, like a MediaItem id */
  id: string;
  title: string;
  at: number;
}

export const epKey = (season: number, episode: number) => `s${season}e${episode}`;

export interface AppState {
  ready: boolean;
  items: Record<string, MediaItem>;
  /** object URLs for cached poster blobs, keyed by item id */
  posterUrls: Record<string, string>;
  /** titles hidden from Explore, synced like the library */
  dismissed: DismissedTitle[];
  /** ids being added from Explore or search, shown as added before TMDB has answered */
  adding: string[];
  /** message from sync for the user, '' when there's nothing to say */
  syncNotice: string;
}

// ─── Derived helpers ─────────────────────────────────────────────────────────

/** Episodes counted for progress: every non-specials episode */
export function countableEpisodes(item: MediaItem): { season: number; ep: EpisodeInfo }[] {
  if (!item.seasons) return [];
  return item.seasons
    .filter((s) => s.n > 0)
    .flatMap((s) => s.episodes.map((ep) => ({ season: s.n, ep })));
}

export function watchedCount(item: MediaItem): number {
  if (item.type === 'movie') return item.watchedAt ? 1 : 0;
  const w = item.watched ?? {};
  return countableEpisodes(item).filter(({ season, ep }) => w[epKey(season, ep.n)]).length;
}

export function totalCount(item: MediaItem): number {
  return item.type === 'movie' ? 1 : countableEpisodes(item).length;
}

export function progressOf(item: MediaItem): number {
  const total = totalCount(item);
  return total === 0 ? 0 : watchedCount(item) / total;
}

export function isFullyWatched(item: MediaItem): boolean {
  const total = totalCount(item);
  return total > 0 && watchedCount(item) >= total;
}

/** Completed follows what's watched: every non-special episode (or the movie) watched, and nothing else */
export function completionStatus(item: MediaItem): WatchStatus {
  if (isFullyWatched(item)) return 'completed';
  if (item.status === 'completed') return watchedCount(item) > 0 ? 'watching' : 'plan';
  return item.status;
}

/** `today` is the local date as YYYY-MM-DD; an episode with no date hasn't aired (TMDB leaves future ones blank) */
export function hasAired(ep: EpisodeInfo, today: string): boolean {
  return !!ep.airDate && ep.airDate <= today;
}

/** Movies saved before release dates were kept only have a year; one from this year might not be out yet */
export function isReleased(movie: MediaItem, today: string): boolean {
  if (movie.releaseDate) return movie.releaseDate <= today;
  return !!movie.year && movie.year < today.slice(0, 4);
}

export function hasPremiered(show: MediaItem, today: string): boolean {
  return countableEpisodes(show).some(({ ep }) => hasAired(ep, today));
}

export function isOut(item: MediaItem, today: string): boolean {
  return item.type === 'movie' ? isReleased(item, today) : hasPremiered(item, today);
}

export function shortSeasonName(name: string): string {
  return name.replace(/^season (\d+)(?=\s*[:–—-])/i, 'S$1');
}

export function airedEpisodes(season: SeasonInfo, today: string): EpisodeInfo[] {
  return season.episodes.filter((ep) => hasAired(ep, today));
}

/** Progress against what's out so far; a watched episode counts as out even when TMDB has no date for it */
export function releasedProgress(item: MediaItem, today: string): { watched: number; released: number } {
  if (item.type === 'movie') return { watched: watchedCount(item), released: 1 };
  const w = item.watched ?? {};
  let watched = 0;
  let released = 0;
  for (const { season, ep } of countableEpisodes(item)) {
    const seen = !!w[epKey(season, ep.n)];
    if (seen) watched++;
    if (seen || hasAired(ep, today)) released++;
  }
  return { watched, released };
}

/** Next unwatched episode in airing order, or null when caught up */
export function nextEpisode(item: MediaItem): { season: number; ep: EpisodeInfo } | null {
  if (item.type !== 'tv') return null;
  const w = item.watched ?? {};
  for (const entry of countableEpisodes(item)) {
    if (!w[epKey(entry.season, entry.ep.n)]) return entry;
  }
  return null;
}

/** Unwatched episodes airing before S{season}E{episode}; specials never count as "before" */
export function earlierUnwatched(item: MediaItem, season: number, episode: number): { season: number; ep: EpisodeInfo }[] {
  if (season === 0) return [];
  const w = item.watched ?? {};
  return countableEpisodes(item).filter(
    (e) => (e.season < season || (e.season === season && e.ep.n < episode)) && !w[epKey(e.season, e.ep.n)],
  );
}

/** Best-guess minutes watched for an item */
export function minutesWatched(item: MediaItem): number {
  if (item.type === 'movie') return item.watchedAt ? (item.runtime ?? 110) : 0;
  const w = item.watched ?? {};
  let mins = 0;
  for (const { season, ep } of countableEpisodes(item)) {
    if (w[epKey(season, ep.n)]) mins += ep.runtime ?? (item.isAnime ? 24 : 40);
  }
  return mins;
}
