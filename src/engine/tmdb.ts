// ─── TMDB client (pure TS) ───────────────────────────────────────────────────
// Talks to our own /api/tmdb proxy, which adds the API key server-side.

import type { AiringInfo, MediaItem, MediaType, SeasonInfo } from './types.ts';

export const IMG = (path: string, size = 'w342') => `https://image.tmdb.org/t/p/${size}${path}`;

async function getJson<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const res = await fetch(`/api/tmdb?${new URLSearchParams({ path, ...params })}`);
  if (res.status === 401) throw new Error('Signed out. Reload the page to sign in again.');
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `TMDB error ${res.status}`);
  }
  return res.json() as Promise<T>;
}

// ─── Search ──────────────────────────────────────────────────────────────────

export interface SearchResult {
  tmdbId: number;
  type: MediaType;
  title: string;
  year?: string;
  posterPath?: string;
  overview: string;
  isAnime: boolean;
}

interface TmdbMultiResult {
  id: number;
  media_type: string;
  name?: string;
  title?: string;
  first_air_date?: string;
  release_date?: string;
  poster_path?: string | null;
  overview?: string;
  genre_ids?: number[];
  original_language?: string;
  origin_country?: string[];
}

const looksAnime = (r: { genre_ids?: number[]; genres?: { id: number }[]; original_language?: string; origin_country?: string[] }) => {
  const genreIds = r.genre_ids ?? r.genres?.map((g) => g.id) ?? [];
  const animation = genreIds.includes(16);
  const jp = r.original_language === 'ja' || (r.origin_country ?? []).includes('JP');
  return animation && jp;
};

export async function searchMulti(query: string): Promise<SearchResult[]> {
  const data = await getJson<{ results: TmdbMultiResult[] }>('/search/multi', {
    query,
    include_adult: 'false',
  });
  return data.results
    .filter((r) => r.media_type === 'tv' || r.media_type === 'movie')
    .map((r) => ({
      tmdbId: r.id,
      type: r.media_type as MediaType,
      title: r.name ?? r.title ?? 'Untitled',
      year: (r.first_air_date ?? r.release_date ?? '').slice(0, 4) || undefined,
      posterPath: r.poster_path ?? undefined,
      overview: r.overview ?? '',
      isAnime: looksAnime(r),
    }));
}

// ─── Full item fetch ─────────────────────────────────────────────────────────

interface TmdbShow {
  id: number;
  name: string;
  first_air_date?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  genres?: { id: number; name: string }[];
  original_language?: string;
  origin_country?: string[];
  seasons?: { season_number: number; name: string; episode_count: number }[];
  status?: string;
  next_episode_to_air?: { season_number: number; episode_number: number; name?: string; air_date?: string } | null;
}

function airingOf(s: TmdbShow): AiringInfo {
  const n = s.next_episode_to_air;
  return {
    status: s.status ?? '',
    next: n?.air_date
      ? { season: n.season_number, episode: n.episode_number, name: n.name || `Episode ${n.episode_number}`, airDate: n.air_date }
      : undefined,
  };
}

/** Just the show's status and next episode: one request, for the schedule */
export async function fetchAiring(tmdbId: number): Promise<AiringInfo> {
  return airingOf(await getJson<TmdbShow>(`/tv/${tmdbId}`));
}

interface TmdbSeason {
  season_number: number;
  name: string;
  episodes?: { episode_number: number; name: string; air_date?: string; runtime?: number | null }[];
}

interface TmdbMovie {
  id: number;
  title: string;
  release_date?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  genres?: { id: number; name: string }[];
  original_language?: string;
  runtime?: number | null;
}

async function fetchSeasons(tvId: number, seasonNumbers: number[]): Promise<SeasonInfo[]> {
  // fetch in small parallel batches to be polite to the API
  const out: SeasonInfo[] = [];
  const batchSize = 5;
  for (let i = 0; i < seasonNumbers.length; i += batchSize) {
    const batch = seasonNumbers.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map((n) => getJson<TmdbSeason>(`/tv/${tvId}/season/${n}`)),
    );
    for (const s of results) {
      out.push({
        n: s.season_number,
        name: s.name || `Season ${s.season_number}`,
        episodes: (s.episodes ?? []).map((e) => ({
          n: e.episode_number,
          name: e.name || `Episode ${e.episode_number}`,
          airDate: e.air_date || undefined,
          runtime: e.runtime ?? undefined,
        })),
      });
    }
  }
  return out.sort((a, b) => a.n - b.n);
}

/** Build a full MediaItem (without status/rating — the store sets those) */
export async function fetchFullItem(type: MediaType, tmdbId: number): Promise<Omit<MediaItem, 'status' | 'rating' | 'note' | 'addedAt'>> {
  if (type === 'movie') {
    const m = await getJson<TmdbMovie>(`/movie/${tmdbId}`);
    return {
      id: `movie-${m.id}`,
      tmdbId: m.id,
      type: 'movie',
      isAnime: looksAnime(m) || (m.original_language === 'ja' && (m.genres ?? []).some((g) => g.id === 16)),
      title: m.title,
      year: (m.release_date ?? '').slice(0, 4) || undefined,
      overview: m.overview ?? '',
      genres: (m.genres ?? []).map((g) => g.name),
      posterPath: m.poster_path ?? undefined,
      backdropPath: m.backdrop_path ?? undefined,
      runtime: m.runtime ?? undefined,
    };
  }
  const s = await getJson<TmdbShow>(`/tv/${tmdbId}`);
  const seasonNumbers = (s.seasons ?? []).map((x) => x.season_number);
  const seasons = await fetchSeasons(s.id, seasonNumbers);
  return {
    id: `tv-${s.id}`,
    tmdbId: s.id,
    type: 'tv',
    isAnime: looksAnime(s),
    title: s.name,
    year: (s.first_air_date ?? '').slice(0, 4) || undefined,
    overview: s.overview ?? '',
    genres: (s.genres ?? []).map((g) => g.name),
    posterPath: s.poster_path ?? undefined,
    backdropPath: s.backdrop_path ?? undefined,
    seasons,
    watched: {},
    airing: airingOf(s),
  };
}

/** Download a poster as a Blob for offline caching. Returns null on failure. */
export async function fetchPosterBlob(posterPath: string): Promise<Blob | null> {
  try {
    const res = await fetch(IMG(posterPath, 'w342'));
    if (!res.ok) return null;
    return await res.blob();
  } catch {
    return null;
  }
}
