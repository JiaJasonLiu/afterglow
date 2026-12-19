// ─── TMDB client (pure TS) ───────────────────────────────────────────────────
// Talks to our own /api/tmdb proxy, which adds the API key server-side.

import type { AiringInfo, MediaItem, MediaType, SeasonInfo } from './types.ts';

export const IMG = (path: string, size = 'w342') => `https://image.tmdb.org/t/p/${size}${path}`;

async function getJson<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const res = await fetch(`/api/tmdb?${new URLSearchParams({ path, ...params })}`);
  if (res.status === 401) throw new Error('Signed out. Sign in again to carry on.');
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
  /** TMDB's 0–10 audience score */
  voteAverage?: number;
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
  vote_average?: number;
}

const looksAnime = (r: { genre_ids?: number[]; genres?: { id: number }[]; original_language?: string; origin_country?: string[] }) => {
  const genreIds = r.genre_ids ?? r.genres?.map((g) => g.id) ?? [];
  const animation = genreIds.includes(16);
  const jp = r.original_language === 'ja' || (r.origin_country ?? []).includes('JP');
  return animation && jp;
};

const toResult = (r: TmdbMultiResult, type: MediaType): SearchResult => ({
  tmdbId: r.id,
  type,
  title: r.name ?? r.title ?? 'Untitled',
  year: (r.first_air_date ?? r.release_date ?? '').slice(0, 4) || undefined,
  posterPath: r.poster_path ?? undefined,
  overview: r.overview ?? '',
  isAnime: looksAnime(r),
  voteAverage: r.vote_average || undefined,
});

export async function searchMulti(query: string): Promise<SearchResult[]> {
  const data = await getJson<{ results: TmdbMultiResult[] }>('/search/multi', {
    query,
    include_adult: 'false',
  });
  return data.results
    .filter((r) => r.media_type === 'tv' || r.media_type === 'movie')
    .map((r) => toResult(r, r.media_type as MediaType));
}

// ─── Explore feeds ───────────────────────────────────────────────────────────

/** Titles TMDB recommends to people who liked this one */
export async function fetchRecommendations(type: MediaType, tmdbId: number): Promise<SearchResult[]> {
  const data = await getJson<{ results: TmdbMultiResult[] }>(`/${type}/${tmdbId}/recommendations`);
  return data.results.map((r) => toResult(r, type));
}

/** One page of TMDB's discover search; `params` are TMDB's own filters */
export async function discover(type: MediaType, params: Record<string, string>): Promise<SearchResult[]> {
  const data = await getJson<{ results: TmdbMultiResult[] }>(`/discover/${type}`, { include_adult: 'false', ...params });
  return data.results.map((r) => toResult(r, type));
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
  episodes?: {
    episode_number: number;
    name: string;
    air_date?: string;
    runtime?: number | null;
    overview?: string;
    still_path?: string | null;
    vote_average?: number;
  }[];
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

// ─── Episode details (synopsis, still, rating), kept in memory per TMDB season ──

export interface EpisodeDetails {
  overview: string;
  stillPath?: string;
  voteAverage?: number;
}

type SeasonDetails = Map<number, EpisodeDetails>;
const seasonDetailsCache = new Map<string, Promise<SeasonDetails>>();

const detailsOf = (s: TmdbSeason): SeasonDetails =>
  new Map(
    (s.episodes ?? []).map((e) => [
      e.episode_number,
      { overview: e.overview ?? '', stillPath: e.still_path ?? undefined, voteAverage: e.vote_average || undefined },
    ]),
  );

/** Every episode's details for one TMDB season, fetched at most once a session */
export function fetchSeasonDetails(tvId: number, season: number): Promise<SeasonDetails> {
  const key = `${tvId}-${season}`;
  let p = seasonDetailsCache.get(key);
  if (!p) {
    p = getJson<TmdbSeason>(`/tv/${tvId}/season/${season}`).then(detailsOf);
    p.catch(() => seasonDetailsCache.delete(key));
    seasonDetailsCache.set(key, p);
  }
  return p;
}

/** One episode's details, by TMDB's own season and episode numbers */
export async function fetchEpisodeDetails(tvId: number, season: number, episode: number): Promise<EpisodeDetails> {
  return (await fetchSeasonDetails(tvId, season)).get(episode) ?? { overview: '' };
}

// TMDB allows 20 appends a call; 10 keeps long shows' seasons well under Vercel's 4.5 MB response limit
const APPEND_LIMIT = 10;

async function fetchSeasons(tvId: number, seasonNumbers: number[]): Promise<SeasonInfo[]> {
  const chunks: number[][] = [];
  for (let i = 0; i < seasonNumbers.length; i += APPEND_LIMIT) chunks.push(seasonNumbers.slice(i, i + APPEND_LIMIT));
  const responses = await Promise.all(
    chunks.map((nums) =>
      getJson<Record<string, TmdbSeason | undefined>>(`/tv/${tvId}`, {
        append_to_response: nums.map((n) => `season/${n}`).join(','),
      }),
    ),
  );
  const seasons = responses.flatMap((r, i) => chunks[i].map((n) => r[`season/${n}`]).filter((x): x is TmdbSeason => !!x));
  for (const s of seasons) seasonDetailsCache.set(`${tvId}-${s.season_number}`, Promise.resolve(detailsOf(s)));
  return seasons
    .map((s) => ({
      n: s.season_number,
      name: s.name || `Season ${s.season_number}`,
      episodes: (s.episodes ?? []).map((e) => ({
        n: e.episode_number,
        name: e.name || `Episode ${e.episode_number}`,
        airDate: e.air_date || undefined,
        runtime: e.runtime ?? undefined,
      })),
    }))
    .sort((a, b) => a.n - b.n);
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
  // a subtitle may follow, as in Bleach's "Season 1: The Substitute"
  if (!groups.every((g) => /^season \d+(\s*[:–—-].*)?$/i.test(g.name.trim()))) return undefined;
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

/** Regular seasons from a matching episode group, or undefined to use TMDB's seasons */
async function fetchGroupSplit(s: TmdbShow): Promise<SeasonInfo[] | undefined> {
  const groupId = pickSeasonsGroup(s.seasons ?? [], s.episode_groups?.results ?? []);
  if (!groupId) return undefined;
  return seasonsFromGroup(await getJson<TmdbGroupDetail>(`/tv/episode_group/${groupId}`), s.seasons ?? []);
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
      releaseDate: m.release_date || undefined,
    };
  }
  const s = await getJson<TmdbShow>(`/tv/${tmdbId}`, { append_to_response: 'episode_groups' });
  // Side by side, not one after the other: TMDB's own seasons are needed either way, for specials and episode details
  const [split, own] = await Promise.all([
    fetchGroupSplit(s).catch(() => undefined),
    fetchSeasons(s.id, (s.seasons ?? []).map((x) => x.season_number)),
  ]);
  const seasons = split ? [...own.filter((x) => x.n === 0), ...split] : own;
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
    // its own URL: the copy an <img> already cached comes without CORS headers, and reusing it fails
    const res = await fetch(`${IMG(posterPath, 'w342')}?offline=1`);
    if (!res.ok) return null;
    return await res.blob();
  } catch {
    return null;
  }
}
