// ─── Explore: recommendations built from the library (pure, except loadExplore) ──

import { discover, fetchRecommendations, type SearchResult } from './tmdb.ts';
import type { DismissedTitle, MediaItem, MediaType } from './types.ts';

export type ExploreKind = 'shows' | 'movies';

export const mediaTypeOf = (kind: ExploreKind): MediaType => (kind === 'movies' ? 'movie' : 'tv');

// Library genres are stored by name, and TMDB's TV and movie genres differ, so both map to shared names
const GENRE_IDS: Record<string, { tv?: number; movie?: number }> = {
  Action: { tv: 10759, movie: 28 },
  Adventure: { tv: 10759, movie: 12 },
  Animation: { tv: 16, movie: 16 },
  Comedy: { tv: 35, movie: 35 },
  Crime: { tv: 80, movie: 80 },
  Documentary: { tv: 99, movie: 99 },
  Drama: { tv: 18, movie: 18 },
  Family: { tv: 10751, movie: 10751 },
  Fantasy: { tv: 10765, movie: 14 },
  History: { movie: 36 },
  Horror: { movie: 27 },
  Kids: { tv: 10762 },
  Music: { movie: 10402 },
  Mystery: { tv: 9648, movie: 9648 },
  Romance: { movie: 10749 },
  'Science Fiction': { tv: 10765, movie: 878 },
  Thriller: { movie: 53 },
  War: { tv: 10768, movie: 10752 },
  Western: { tv: 37, movie: 37 },
};

const ALIASES: Record<string, string[]> = {
  'Action & Adventure': ['Action', 'Adventure'],
  'Sci-Fi & Fantasy': ['Science Fiction', 'Fantasy'],
  'War & Politics': ['War'],
};

// News, reality, soap and talk shows crowd out the scripted shows people track here
const TV_NOISE = '10763,10764,10766,10767';

/** How much a title says you like its kind of thing, from -1 (dropped) to 1 (rated 5) */
export function liking(item: MediaItem): number {
  if (item.status === 'dropped') return -1;
  if (item.rating > 0) return (item.rating - 2.5) / 2.5;
  if (item.emotion) return item.emotion === 'meh' || item.emotion === 'angry' ? -0.4 : 0.6;
  if (item.status === 'completed') return 0.4;
  if (item.status === 'watching') return 0.3;
  return 0.1;
}

const SEED_MIN = 0.6; // a 4-star rating, or a positive feeling on an unrated title

export interface Taste {
  /** best-liked titles of this kind, whose TMDB recommendations make "For you" */
  seeds: { tmdbId: number; weight: number }[];
  /** liked genres with a TMDB id for this kind, best first; Animation is left to `anime` */
  genres: { name: string; id: number; score: number }[];
  /** summed liking of anime titles */
  anime: number;
}

export function buildTaste(items: MediaItem[], kind: ExploreKind, maxSeeds = 6): Taste {
  const type = mediaTypeOf(kind);
  const scores = new Map<string, number>();
  let anime = 0;
  for (const item of items) {
    const like = liking(item);
    if (item.isAnime) anime += like;
    const names = new Set(item.genres.flatMap((g) => ALIASES[g] ?? [g]));
    for (const name of names) scores.set(name, (scores.get(name) ?? 0) + like);
  }

  const genres: Taste['genres'] = [];
  const seenIds = new Set<number>();
  for (const [name, score] of [...scores].sort((a, b) => b[1] - a[1])) {
    const id = GENRE_IDS[name]?.[type];
    if (!id || score <= 0 || name === 'Animation' || seenIds.has(id)) continue;
    seenIds.add(id);
    genres.push({ name, id, score });
  }

  const seeds = items
    .filter((i) => i.type === type && liking(i) >= SEED_MIN)
    .sort((a, b) => liking(b) - liking(a) || b.addedAt - a.addedAt)
    .slice(0, maxSeeds)
    .map((i) => ({ tmdbId: i.tmdbId, weight: liking(i) }));

  return { seeds, genres, anime };
}

/** Merge each seed's recommendations: a title several seeds suggest, near the top, ranks first */
export function rankRecommendations(lists: { weight: number; results: SearchResult[] }[]): SearchResult[] {
  const ranked = new Map<string, { result: SearchResult; score: number }>();
  for (const { weight, results } of lists) {
    results.forEach((result, i) => {
      const key = `${result.type}-${result.tmdbId}`;
      const score = weight * (1 - i / (results.length + 1));
      const entry = ranked.get(key);
      if (entry) entry.score += score;
      else ranked.set(key, { result, score });
    });
  }
  return [...ranked.values()].sort((a, b) => b.score - a.score).map((e) => e.result);
}

export interface ExploreRow {
  id: string;
  title: string;
  params: Record<string, string>;
}

const addDays = (isoDate: string, days: number) => {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** The discover rows for a taste; `today` is the local date as YYYY-MM-DD */
export function discoverRows(taste: Taste, kind: ExploreKind, today: string): ExploreRow[] {
  const tv = kind === 'shows';
  const base: Record<string, string> = tv ? { without_genres: TV_NOISE } : {};
  const topGenres = taste.genres.slice(0, 3).map((g) => g.id).join('|'); // `|` is OR in TMDB's filters
  const inTaste: Record<string, string> = topGenres ? { with_genres: topGenres } : {};
  const rows: ExploreRow[] = [];

  if (taste.anime >= 1) {
    rows.push({
      id: 'anime',
      title: 'Because you watch anime',
      params: {
        ...base,
        with_genres: '16',
        ...(tv ? { with_origin_country: 'JP' } : { with_original_language: 'ja' }),
        sort_by: 'popularity.desc',
        'vote_average.gte': '7',
        'vote_count.gte': '50',
      },
    });
  }
  for (const g of taste.genres.slice(0, 2)) {
    rows.push({
      id: `genre-${g.id}`,
      title: `Because you like ${g.name}`,
      params: { ...base, with_genres: String(g.id), sort_by: 'popularity.desc', 'vote_average.gte': '7', 'vote_count.gte': '100' },
    });
  }
  const dateField = tv ? 'first_air_date' : 'primary_release_date';
  rows.push({
    id: 'soon',
    title: 'Coming soon',
    params: {
      ...base,
      ...inTaste,
      [`${dateField}.gte`]: addDays(today, 1),
      [`${dateField}.lte`]: addDays(today, 120),
      sort_by: 'popularity.desc',
    },
  });
  rows.push({
    id: 'top',
    title: 'Highly rated',
    params: { ...base, ...inTaste, sort_by: 'vote_average.desc', 'vote_count.gte': tv ? '300' : '1000' },
  });
  return rows;
}

/** Drop what's already in the library or marked not interested, and repeats */
export function unseen(results: SearchResult[], inLibrary: (id: string) => boolean, dismissed: DismissedTitle[]): SearchResult[] {
  const hidden = new Set(dismissed.map((d) => d.id));
  const seen = new Set<string>();
  return results.filter((r) => {
    const id = `${r.type}-${r.tmdbId}`;
    if (seen.has(id) || hidden.has(id) || inLibrary(id)) return false;
    seen.add(id);
    return true;
  });
}

export interface ExploreSection {
  id: string;
  title: string;
  results: SearchResult[];
  error?: string;
}

const message = (e: unknown) => (e instanceof Error ? e.message : 'Could not load this row.');

/** Fetch every section for a taste in parallel; one failing row doesn't sink the rest */
export async function loadExplore(taste: Taste, kind: ExploreKind, today: string): Promise<ExploreSection[]> {
  const type = mediaTypeOf(kind);
  const forYou = async (): Promise<ExploreSection | null> => {
    if (taste.seeds.length === 0) return null;
    const lists = await Promise.allSettled(
      taste.seeds.map(async (s) => ({ weight: s.weight, results: await fetchRecommendations(type, s.tmdbId) })),
    );
    const ok = lists.flatMap((l) => (l.status === 'fulfilled' ? [l.value] : []));
    const failed = lists.find((l): l is PromiseRejectedResult => l.status === 'rejected');
    if (ok.length === 0 && failed) return { id: 'for-you', title: 'For you', results: [], error: message(failed.reason) };
    return { id: 'for-you', title: 'For you', results: rankRecommendations(ok) };
  };
  const rows = discoverRows(taste, kind, today).map(async (row): Promise<ExploreSection> => {
    try {
      return { id: row.id, title: row.title, results: await discover(type, row.params) };
    } catch (e) {
      return { id: row.id, title: row.title, results: [], error: message(e) };
    }
  });
  const sections = await Promise.all([forYou(), ...rows]);
  return sections.filter((s): s is ExploreSection => s !== null);
}
