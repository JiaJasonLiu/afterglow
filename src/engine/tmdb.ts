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
  episode_groups?: { results?: TmdbGroupSummary[] };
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

// ─── Episode groups: TMDB often files every cour of an anime under Season 1 ──

export interface TmdbGroupSummary {
  id: string;
  name: string;
  group_count: number;
  episode_count: number;
}

interface TmdbGroupEpisode {
  season_number: number;
  episode_number: number;
  order: number;
  name: string;
  air_date?: string | null;
  runtime?: number | null;
}

interface TmdbGroupDetail {
  groups: { name: string; order: number; episodes: TmdbGroupEpisode[] }[];
}

type TmdbSeasonSummary = { season_number: number; episode_count: number };

const regularOf = (seasons: TmdbSeasonSummary[]) => {
  const regular = seasons.filter((s) => s.season_number > 0);
  return { count: regular.length, episodes: regular.reduce((sum, s) => sum + s.episode_count, 0) };
};

/** A likely "Seasons" group, judged from the summary alone; seasonsFromGroup makes the real check */
export function pickSeasonsGroup(seasons: TmdbSeasonSummary[], groups: TmdbGroupSummary[]): string | undefined {
  const regular = regularOf(seasons);
  // totals can't be matched exactly here: the group's specials often differ from TMDB's own
  return groups.find(
    (g) => /season/i.test(g.name) && g.group_count > regular.count && g.episode_count >= regular.episodes,
  )?.id;
}

/**
 * Seasons built from a group, or undefined unless its "Season N" sub-groups (specials aside)
 * hold exactly TMDB's regular episodes, split into more seasons than TMDB has
 */
export function seasonsFromGroup(detail: TmdbGroupDetail, seasons: TmdbSeasonSummary[]): SeasonInfo[] | undefined {
  // specials are taken from TMDB's own season 0, so their numbering never changes
  const groups = detail.groups.filter((g) => !/^specials$/i.test(g.name.trim())).sort((a, b) => a.order - b.order);
  if (!groups.every((g) => /^season \d+$/i.test(g.name.trim()))) return undefined;
  const episodes = groups.flatMap((g) => g.episodes);
  const regular = regularOf(seasons);
  if (groups.length <= regular.count || episodes.length !== regular.episodes) return undefined;
  if (episodes.some((e) => e.season_number === 0)) return undefined;
  return groups.map((g, i) => ({
    n: i + 1,
    name: g.name,
    episodes: [...g.episodes]
      .sort((a, b) => a.order - b.order)
      .map((e, j) => ({
        n: j + 1,
        name: e.name || `Episode ${j + 1}`,
        airDate: e.air_date || undefined,
        runtime: e.runtime ?? undefined,
        tmdb: { s: e.season_number, e: e.episode_number },
      })),
  }));
}

/** Seasons from a matching episode group plus TMDB's specials, or undefined to use TMDB's seasons */
async function fetchGroupedSeasons(s: TmdbShow): Promise<SeasonInfo[] | undefined> {
  const groupId = pickSeasonsGroup(s.seasons ?? [], s.episode_groups?.results ?? []);
  if (!groupId) return undefined;
  const split = seasonsFromGroup(await getJson<TmdbGroupDetail>(`/tv/episode_group/${groupId}`), s.seasons ?? []);
  if (!split) return undefined;
  const hasSpecials = (s.seasons ?? []).some((x) => x.season_number === 0);
  return [...(hasSpecials ? await fetchSeasons(s.id, [0]) : []), ...split];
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
  const s = await getJson<TmdbShow>(`/tv/${tmdbId}`, { append_to_response: 'episode_groups' });
  const seasons =
    (await fetchGroupedSeasons(s)) ?? (await fetchSeasons(s.id, (s.seasons ?? []).map((x) => x.season_number)));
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

export interface EpisodeDetails {
  overview: string;
  stillPath?: string;
  voteAverage?: number;
}

/** One episode's extra details, fetched on demand and never stored */
export async function fetchEpisode(tvId: number, season: number, episode: number): Promise<EpisodeDetails> {
  const e = await getJson<{ overview?: string; still_path?: string | null; vote_average?: number }>(
    `/tv/${tvId}/season/${season}/episode/${episode}`,
  );
  return {
    overview: e.overview ?? '',
    stillPath: e.still_path ?? undefined,
    voteAverage: e.vote_average || undefined,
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
