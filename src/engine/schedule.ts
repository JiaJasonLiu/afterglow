// ─── Upcoming-episode schedule (pure) ────────────────────────────────────────

import { countableEpisodes, type MediaItem, type NextAiring } from './types.ts';

export interface ScheduleEntry extends NextAiring {
  item: MediaItem;
  daysAway: number;
}

export interface Schedule {
  /** the last week's episodes, oldest first; daysAway is negative */
  aired: ScheduleEntry[];
  today: ScheduleEntry[];
  tomorrow: ScheduleEntry[];
  /** after tomorrow, up to Sunday */
  thisWeek: ScheduleEntry[];
  /** the Monday to Sunday after that */
  nextWeek: ScheduleEntry[];
  later: ScheduleEntry[];
  /** still running, but TMDB has no date for the next episode */
  noDate: MediaItem[];
}

const ENDED = new Set(['Ended', 'Canceled']);
const AIRED_WINDOW_DAYS = 7;

/** Whole days between two YYYY-MM-DD dates, without time zones getting involved */
const utc = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));

function daysBetween(from: string, to: string): number {
  return Math.round((utc(to) - utc(from)) / 86_400_000);
}

/** Weeks end on Sunday: 0 on a Sunday, 6 on a Monday */
function daysToSunday(date: string): number {
  return (7 - new Date(utc(date)).getUTCDay()) % 7;
}

/** Fallback for shows not checked yet: first stored episode dated today or later */
function storedNext(item: MediaItem, today: string): NextAiring | undefined {
  for (const s of item.seasons ?? []) {
    if (s.n === 0) continue;
    const ep = s.episodes.find((e) => e.airDate && e.airDate >= today);
    if (ep) return { season: s.n, episode: ep.n, name: ep.name, airDate: ep.airDate! };
  }
  return undefined;
}

/** TMDB numbers the next episode its own way; a show split by an episode group numbers it ours */
function inOurNumbering(item: MediaItem, next: NextAiring): NextAiring {
  for (const s of item.seasons ?? []) {
    const ep = s.episodes.find((e) => e.tmdb?.s === next.season && e.tmdb.e === next.episode);
    if (ep) return { ...next, season: s.n, episode: ep.n };
  }
  return next;
}

/** `today` is the local date as YYYY-MM-DD */
export function buildSchedule(items: MediaItem[], today: string): Schedule {
  const out: Schedule = { aired: [], today: [], tomorrow: [], thisWeek: [], nextWeek: [], later: [], noDate: [] };
  const weekEnd = daysToSunday(today);
  for (const item of items) {
    if (item.type !== 'tv' || item.status === 'dropped') continue;
    for (const { season, ep } of countableEpisodes(item)) {
      if (!ep.airDate) continue;
      const daysAway = daysBetween(today, ep.airDate);
      if (daysAway < 0 && daysAway >= -AIRED_WINDOW_DAYS) {
        out.aired.push({ season, episode: ep.n, name: ep.name, airDate: ep.airDate, item, daysAway });
      }
    }
    if (item.airing && ENDED.has(item.airing.status)) continue;

    const airing = item.airing?.next && inOurNumbering(item, item.airing.next);
    const next = item.airing ? airing : storedNext(item, today);
    const daysAway = next ? daysBetween(today, next.airDate) : -1;
    if (!next || daysAway < 0) {
      if (item.airing) out.noDate.push(item);
      continue;
    }
    const entry = { ...next, item, daysAway };
    if (daysAway === 0) out.today.push(entry);
    else if (daysAway === 1) out.tomorrow.push(entry);
    else if (daysAway <= weekEnd) out.thisWeek.push(entry);
    else if (daysAway <= weekEnd + 7) out.nextWeek.push(entry);
    else out.later.push(entry);
  }
  for (const list of [out.aired, out.today, out.tomorrow, out.thisWeek, out.nextWeek, out.later]) {
    list.sort((a, b) => a.daysAway - b.daysAway || a.item.title.localeCompare(b.item.title) || a.episode - b.episode);
  }
  out.noDate.sort((a, b) => a.title.localeCompare(b.title));
  return out;
}

export function localToday(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
