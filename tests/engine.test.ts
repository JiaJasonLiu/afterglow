// Headless engine tests — pure logic, no DOM, no IndexedDB.
import assert from 'node:assert/strict';
import {
  airedEpisodes, completionStatus, earlierUnwatched, epKey, hasAired, hasPremiered, isOut, isReleased, nextEpisode, progressOf, releasedProgress, shortSeasonName, totalCount, watchedCount, minutesWatched,
  type MediaItem,
} from '../src/engine/types.ts';
import { computeStats } from '../src/engine/stats.ts';

const show = (over: Partial<MediaItem> = {}): MediaItem => ({
  id: 'tv-1', tmdbId: 1, type: 'tv', isAnime: true, title: 'Test Anime',
  overview: '', genres: [], status: 'watching', rating: 0, note: '', addedAt: Date.now(),
  seasons: [
    { n: 0, name: 'Specials', episodes: [{ n: 1, name: 'OVA' }] },
    { n: 1, name: 'Season 1', episodes: [
      { n: 1, name: 'Ep1', runtime: 24 }, { n: 2, name: 'Ep2', runtime: 24 }, { n: 3, name: 'Ep3' },
    ]},
    { n: 2, name: 'Season 2', episodes: [{ n: 1, name: 'S2E1', runtime: 25 }] },
  ],
  watched: {},
  ...over,
});

// aired = dated today or earlier; undated counts as not aired yet
assert.equal(hasAired({ n: 1, name: 'a', airDate: '2026-12-12' }, '2026-12-13'), true);
assert.equal(hasAired({ n: 1, name: 'a', airDate: '2026-12-13' }, '2026-12-13'), true);
assert.equal(hasAired({ n: 1, name: 'a', airDate: '2026-12-14' }, '2026-12-13'), false);
assert.equal(hasAired({ n: 1, name: 'a' }, '2026-12-13'), false);

// a movie is released on its release date; one saved before release dates were kept falls back to its year
const film = (over: Partial<MediaItem> = {}): MediaItem => ({
  id: 'movie-1', tmdbId: 1, type: 'movie', isAnime: false, title: 'Film',
  overview: '', genres: [], status: 'plan', rating: 0, note: '', addedAt: 0, ...over,
});
assert.equal(isReleased(film({ releaseDate: '2026-12-13', year: '2026' }), '2026-12-13'), true);
assert.equal(isReleased(film({ releaseDate: '2026-12-14', year: '2026' }), '2026-12-13'), false);
assert.equal(isReleased(film({ year: '2025' }), '2026-12-13'), true);
assert.equal(isReleased(film({ year: '2026' }), '2026-12-13'), false); // could still be coming out this year
assert.equal(isReleased(film({ year: '2027' }), '2026-12-13'), false);
assert.equal(isReleased(film(), '2026-12-13'), false);

// a show has premiered once a non-special episode has aired; an aired special alone doesn't count
const upcomingShow = (airDate?: string, specialAirDate?: string) => show({ seasons: [
  { n: 0, name: 'Specials', episodes: [{ n: 1, name: 'Promo', airDate: specialAirDate }] },
  { n: 1, name: 'Season 1', episodes: [{ n: 1, name: 'Ep1', airDate }, { n: 2, name: 'Ep2' }] },
] });
assert.equal(hasPremiered(upcomingShow('2026-12-13'), '2026-12-13'), true);
assert.equal(hasPremiered(upcomingShow('2027-01-10'), '2026-12-13'), false);
assert.equal(hasPremiered(upcomingShow(undefined, '2026-11-01'), '2026-12-13'), false);
assert.equal(hasPremiered(show({ seasons: [] }), '2026-12-13'), false);
assert.equal(isOut(film({ releaseDate: '2026-12-18' }), '2026-12-13'), false);
assert.equal(isOut(film({ releaseDate: '2026-12-01' }), '2026-12-13'), true);
assert.equal(isOut(upcomingShow('2027-01-10'), '2026-12-13'), false);
assert.equal(isOut(upcomingShow('2026-12-01'), '2026-12-13'), true);

// marking a whole season only covers what has aired
assert.deepEqual(
  airedEpisodes({ n: 1, name: 'S1', episodes: [
    { n: 1, name: 'a', airDate: '2026-12-06' }, { n: 2, name: 'b', airDate: '2026-12-13' },
    { n: 3, name: 'c', airDate: '2026-12-20' }, { n: 4, name: 'd' },
  ]}, '2026-12-13').map((ep) => ep.n),
  [1, 2],
);

// progress against what's out: unaired episodes don't count, specials never do, a watched undated one does
const airingNow = (watched: MediaItem['watched'] = {}) => show({ watched, seasons: [
  { n: 0, name: 'Specials', episodes: [{ n: 1, name: 'OVA', airDate: '2026-11-01' }] },
  { n: 1, name: 'Season 1', episodes: [
    { n: 1, name: 'a', airDate: '2026-12-06' }, { n: 2, name: 'b', airDate: '2026-12-13' },
    { n: 3, name: 'c', airDate: '2026-12-20' }, { n: 4, name: 'd' },
  ] },
] });
assert.deepEqual(releasedProgress(airingNow(), '2026-12-13'), { watched: 0, released: 2 });
assert.deepEqual(releasedProgress(airingNow({ [epKey(1, 1)]: { at: 1 } }), '2026-12-13'), { watched: 1, released: 2 });
assert.deepEqual(releasedProgress(airingNow({ [epKey(1, 1)]: { at: 1 }, [epKey(1, 2)]: { at: 1 } }), '2026-12-13'), { watched: 2, released: 2 });
assert.deepEqual(releasedProgress(airingNow({ [epKey(1, 4)]: { at: 1 } }), '2026-12-13'), { watched: 1, released: 3 });
assert.deepEqual(releasedProgress(airingNow(), '2026-12-01'), { watched: 0, released: 0 });

// a season with a subtitle shows as S<n>; a bare "Season <n>" stays whole
assert.equal(shortSeasonName('Season 17: Thousand-Year Blood War'), 'S17: Thousand-Year Blood War');
assert.equal(shortSeasonName('Season 2'), 'Season 2');
assert.equal(shortSeasonName('Specials'), 'Specials');

// specials excluded from progress
assert.equal(totalCount(show()), 4);

// next episode walks airing order and skips watched
const s1 = show({ watched: { [epKey(1, 1)]: { at: 1 } } });
assert.deepEqual(nextEpisode(s1)!.season, 1);
assert.equal(nextEpisode(s1)!.ep.n, 2);

const s2 = show({ watched: { [epKey(1, 1)]: { at: 1 }, [epKey(1, 2)]: { at: 2 }, [epKey(1, 3)]: { at: 3 } } });
assert.equal(nextEpisode(s2)!.season, 2);
assert.equal(nextEpisode(s2)!.ep.n, 1);

// caught up -> null
const done = show({ watched: {
  [epKey(1,1)]: {at:1}, [epKey(1,2)]: {at:2}, [epKey(1,3)]: {at:3}, [epKey(2,1)]: {at:4},
}});
assert.equal(nextEpisode(done), null);
assert.equal(progressOf(done), 1);
assert.equal(watchedCount(done), 4);

// earlier unwatched: airing order before the target, skipping watched and specials
const gaps = (item: MediaItem, s: number, e: number) => earlierUnwatched(item, s, e).map((x) => epKey(x.season, x.ep.n));
assert.deepEqual(gaps(show(), 2, 1), ['s1e1', 's1e2', 's1e3']);
assert.deepEqual(gaps(s1, 1, 3), ['s1e2']);
assert.deepEqual(gaps(show(), 1, 1), []);
assert.deepEqual(gaps(show(), 0, 1), []);

// completed follows what's watched; specials don't count
const allMain = { [epKey(1,1)]: {at:1}, [epKey(1,2)]: {at:2}, [epKey(1,3)]: {at:3}, [epKey(2,1)]: {at:4} };
assert.equal(completionStatus(show({ watched: allMain })), 'completed');
assert.equal(completionStatus(show({ status: 'dropped', watched: allMain })), 'completed');
assert.equal(completionStatus(show({ status: 'completed', watched: { [epKey(1,1)]: {at:1}, [epKey(0,1)]: {at:2} } })), 'watching');
assert.equal(completionStatus(show({ status: 'completed', watched: { [epKey(0,1)]: {at:1} } })), 'plan');
assert.equal(completionStatus(show({ status: 'onhold', watched: { [epKey(1,1)]: {at:1} } })), 'onhold');

// runtime fallback: anime default 24min when episode runtime missing
assert.equal(minutesWatched(done), 24 + 24 + 24 + 25);

// movie counting
const movie: MediaItem = {
  id: 'movie-9', tmdbId: 9, type: 'movie', isAnime: false, title: 'Film',
  overview: '', genres: [], status: 'completed', rating: 4.5, note: '',
  addedAt: Date.now(), runtime: 120, watchedAt: Date.now(), emotion: 'loved',
};
assert.equal(totalCount(movie), 1);
assert.equal(watchedCount(movie), 1);
assert.equal(minutesWatched(movie), 120);

// stats aggregation
const withEmotion = show({ watched: {
  [epKey(1,1)]: { at: Date.now(), emotion: 'fun' },
  [epKey(1,2)]: { at: Date.now(), emotion: 'fun' },
}, emotion: 'mindblown' });
const stats = computeStats([withEmotion, movie]);
assert.equal(stats.episodesWatched, 2);
assert.equal(stats.moviesWatched, 1);
assert.equal(stats.minutes, 24 + 24 + 120);
assert.equal(stats.emotionCounts.fun, 2);
assert.equal(stats.emotionCounts.mindblown, 1);
assert.equal(stats.emotionCounts.loved, 1);
assert.equal(stats.mostBinged!.title, 'Test Anime');
assert.equal(stats.recentDays.length, 14);
assert.ok(stats.recentDays[13].count >= 2); // today has activity

// half-star validity range sanity
for (const v of [0, 0.5, 2.5, 5]) assert.ok(v >= 0 && v <= 5 && v * 2 === Math.round(v * 2));

console.log('✓ all engine tests passed');

// ─── mergeRefresh: preserves user state, detects new episodes ────────────────
import { mergeRefresh } from '../src/engine/store.ts';

const old = show({
  status: 'completed',
  rating: 4.5,
  note: 'peak fiction',
  emotion: 'mindblown',
  watched: { [epKey(1,1)]: {at:1,emotion:'fun'}, [epKey(1,2)]: {at:2}, [epKey(1,3)]: {at:3}, [epKey(2,1)]: {at:4} },
});
const fresh = {
  id: 'tv-1', tmdbId: 1, type: 'tv' as const, isAnime: true, title: 'Test Anime (Renamed)',
  overview: 'new synopsis', genres: ['Animation'], posterPath: '/new.jpg',
  seasons: [
    ...old.seasons!,
    { n: 3, name: 'Season 3', episodes: [{ n: 1, name: 'S3E1' }, { n: 2, name: 'S3E2' }] },
  ],
  watched: {},
};
const { item: merged, newEpisodes } = mergeRefresh(old, fresh);
assert.equal(newEpisodes, 2);
assert.equal(merged.status, 'watching');        // completed -> watching when new eps land
assert.equal(merged.rating, 4.5);               // user state preserved
assert.equal(merged.note, 'peak fiction');
assert.equal(merged.emotion, 'mindblown');
assert.equal(merged.watched![epKey(1,1)].emotion, 'fun');
assert.equal(merged.title, 'Test Anime (Renamed)');
assert.equal(watchedCount(merged), 4);
assert.equal(nextEpisode(merged)!.season, 3);

// no new episodes -> status untouched
const { item: same, newEpisodes: zero } = mergeRefresh(old, { ...fresh, seasons: old.seasons });
assert.equal(zero, 0);
assert.equal(same.status, 'completed');

// a show marked Completed by hand with episodes left goes back to Watching on refresh
const { item: unfinished } = mergeRefresh(show({ status: 'completed', watched: { [epKey(1,1)]: {at:1} } }), { ...fresh, seasons: old.seasons });
assert.equal(unfinished.status, 'watching');

// a seasons episode group renumbers episodes: progress follows each episode to its new place
const checkIn = (at: number) => ({ at });
const eps = (count: number, from = 1, tmdbSeason?: number) =>
  Array.from({ length: count }, (_, i) => ({
    n: i + 1, name: `Ep ${from + i}`, ...(tmdbSeason ? { tmdb: { s: tmdbSeason, e: from + i } } : {}),
  }));
const lumpedShow = show({
  seasons: [
    { n: 0, name: 'Specials', episodes: [{ n: 1, name: 'OVA' }] },
    { n: 1, name: 'Season 1', episodes: eps(37) },
  ],
  watched: { s0e1: checkIn(1), s1e1: checkIn(2), s1e25: checkIn(3), s1e26: checkIn(4), s1e30: checkIn(5), s9e9: checkIn(6) },
});
const splitSeasons = [
  { n: 0, name: 'Specials', episodes: [{ n: 1, name: 'OVA' }] },
  { n: 1, name: 'Season 1', episodes: eps(25, 1, 1) },
  { n: 2, name: 'Season 2', episodes: eps(12, 26, 1) },
];
const { item: split, newEpisodes: noneNew } = mergeRefresh(lumpedShow, { ...lumpedShow, seasons: splitSeasons });
assert.deepEqual(split.watched, {
  s0e1: checkIn(1), s1e1: checkIn(2), s1e25: checkIn(3), s2e1: checkIn(4), s2e5: checkIn(5),
  s9e9: checkIn(6), // not an episode either side: kept as it was
});
assert.equal(noneNew, 0);
assert.equal(watchedCount(split), 4); // specials not counted

// and back again if TMDB drops the group
const { item: unsplit } = mergeRefresh(split, { ...lumpedShow, seasons: lumpedShow.seasons });
assert.deepEqual(unsplit.watched, lumpedShow.watched);

// refreshing an already-split show changes nothing
assert.deepEqual(mergeRefresh(split, { ...lumpedShow, seasons: splitSeasons }).item.watched, split.watched);

console.log('✓ mergeRefresh tests passed');

// ─── buildSchedule: next airings grouped by how soon ─────────────────────────
import { buildSchedule } from '../src/engine/schedule.ts';

const today = '2026-12-13';
const airingShow = (id: number, over: Partial<MediaItem>): MediaItem =>
  show({ id: `tv-${id}`, tmdbId: id, title: `Show ${id}`, ...over });
const next = (airDate: string) => ({ season: 2, episode: 3, name: 'Next one', airDate });

const sched = buildSchedule([
  airingShow(1, { airing: { status: 'Returning Series', next: next('2026-12-13') } }),
  airingShow(2, { airing: { status: 'Returning Series', next: next('2026-12-14') } }),
  airingShow(3, { airing: { status: 'Returning Series', next: next('2026-12-19') } }),
  airingShow(4, { airing: { status: 'Returning Series', next: next('2027-02-01') } }),
  airingShow(5, { airing: { status: 'Returning Series' } }),                          // no date yet
  airingShow(6, { airing: { status: 'Ended' } }),                                     // left out
  airingShow(7, { status: 'dropped', airing: { status: 'Returning Series', next: next('2026-12-13') } }),
  airingShow(8, { airing: { status: 'Returning Series', next: next('2026-12-01') } }), // stale: aired since the last check
  airingShow(9, { status: 'completed', airing: { status: 'Returning Series', next: next('2026-12-20') } }),
  movie,
], today);

assert.deepEqual(sched.today.map((e) => e.item.id), ['tv-1']);
assert.deepEqual(sched.tomorrow.map((e) => e.item.id), ['tv-2']);
// today is a Sunday, so this week is over and Monday onwards is next week
assert.deepEqual(sched.thisWeek, []);
assert.deepEqual(sched.nextWeek.map((e) => e.item.id), ['tv-3', 'tv-9']); // soonest first
assert.deepEqual(sched.later.map((e) => e.item.id), ['tv-4']);
assert.deepEqual(sched.noDate.map((i) => i.id), ['tv-5', 'tv-8']);
assert.equal(sched.nextWeek[0].daysAway, 6);
assert.equal(sched.later[0].daysAway, 50);

// midweek: Wednesday 16th → this week runs to Sunday 20th, next week is 21st–27th
const weekOf = (airDate: string) => {
  const s = buildSchedule([airingShow(12, { airing: { status: 'Returning Series', next: next(airDate) } })], '2026-12-16');
  return (['today', 'tomorrow', 'thisWeek', 'nextWeek', 'later'] as const).find((k) => s[k].length > 0);
};
assert.equal(weekOf('2026-12-18'), 'thisWeek');
assert.equal(weekOf('2026-12-20'), 'thisWeek');
assert.equal(weekOf('2026-12-21'), 'nextWeek');
assert.equal(weekOf('2026-12-27'), 'nextWeek');
assert.equal(weekOf('2026-12-28'), 'later');

// not checked yet: falls back to the first future-dated episode in stored seasons
const unchecked = airingShow(10, { seasons: [
  { n: 1, name: 'S1', episodes: [{ n: 1, name: 'Aired', airDate: '2026-11-01' }, { n: 2, name: 'Soon', airDate: '2026-12-15' }] },
]});
const fallback = buildSchedule([unchecked], today);
assert.equal(fallback.nextWeek[0].episode, 2);
assert.equal(fallback.nextWeek[0].name, 'Soon');

// a show split by an episode group: TMDB's S1E35 is our S2E10
const splitAiring = airingShow(11, {
  seasons: [
    { n: 1, name: 'Season 1', episodes: [{ n: 1, name: 'A', tmdb: { s: 1, e: 1 } }] },
    { n: 2, name: 'Season 2', episodes: Array.from({ length: 12 }, (_, i) => ({ n: i + 1, name: `B${i}`, tmdb: { s: 1, e: 26 + i } })) },
  ],
  airing: { status: 'Returning Series', next: { season: 1, episode: 35, name: 'Episode 35', airDate: today } },
});
const splitEntry = buildSchedule([splitAiring], today).today[0];
assert.deepEqual([splitEntry.season, splitEntry.episode, splitEntry.name], [2, 10, 'Episode 35']);

// already aired: the last 7 days, oldest first, specials and dropped shows left out, ended shows kept
const airedSched = buildSchedule([
  airingShow(20, { airing: { status: 'Ended' }, seasons: [
    { n: 0, name: 'Specials', episodes: [{ n: 1, name: 'OVA', airDate: '2026-12-12' }] },
    { n: 1, name: 'S1', episodes: [
      { n: 1, name: 'Too old', airDate: '2026-12-05' }, { n: 2, name: 'Week ago', airDate: '2026-12-06' },
      { n: 3, name: 'Yesterday', airDate: '2026-12-12' }, { n: 4, name: 'Today', airDate: today }, { n: 5, name: 'Undated' },
    ] },
  ] }),
  airingShow(21, { status: 'dropped', seasons: [{ n: 1, name: 'S1', episodes: [{ n: 1, name: 'x', airDate: '2026-12-12' }] }] }),
], today);
assert.deepEqual(airedSched.aired.map((e) => [e.name, e.daysAway]), [['Week ago', -7], ['Yesterday', -1]]);
assert.deepEqual(sched.aired, []);

console.log('✓ buildSchedule tests passed');

// ─── Episode groups: split anime TMDB lumps into one season ─────────────────
{
  const { pickSeasonsGroup, seasonsFromGroup } = await import('../src/engine/tmdb.ts');
  const ep = (s: number, e: number, order: number) =>
    ({ season_number: s, episode_number: e, order, name: `Ep ${e}`, air_date: `2026-01-${String(e).padStart(2, '0')}`, runtime: 24 });
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

  // Blue Box: TMDB has one 37-episode season; a "Seasons" group splits it 25 + 12
  const lumped = [{ season_number: 1, episode_count: 37 }];
  const groups = [
    { id: 'bluray', name: 'Blu-ray (ja-JP)', group_count: 6, episode_count: 25 },
    { id: 'cours', name: 'Cours (Path)', group_count: 3, episode_count: 37 },
    { id: 'seasons', name: 'Seasons', group_count: 2, episode_count: 37 },
  ];
  assert.equal(pickSeasonsGroup(lumped, groups), 'seasons');
  // specials don't count towards the total the group must cover
  assert.equal(pickSeasonsGroup([{ season_number: 0, episode_count: 4 }, ...lumped], groups), 'seasons');

  // a group that misses episodes, or doesn't split further than TMDB already does, is ignored
  assert.equal(pickSeasonsGroup(lumped, [{ id: 'x', name: 'Seasons', group_count: 2, episode_count: 30 }]), undefined);
  const twoSeasons = [{ season_number: 1, episode_count: 10 }, { season_number: 2, episode_count: 10 }];
  assert.equal(pickSeasonsGroup(twoSeasons, [{ id: 'x', name: 'Seasons', group_count: 2, episode_count: 20 }]), undefined);
  assert.equal(pickSeasonsGroup(lumped, []), undefined);

  // the group's own order wins, numbering restarts per season, and each episode keeps its TMDB position
  const split = seasonsFromGroup({
    groups: [
      { name: 'Season 2', order: 1, episodes: range(26, 37).reverse().map((e) => ep(1, e, e - 26)) },
      { name: 'Season 1', order: 0, episodes: range(1, 25).map((e) => ep(1, e, e - 1)) },
    ],
  }, lumped);
  assert.ok(split);
  assert.deepEqual(split.map((s) => [s.n, s.name, s.episodes.length]), [[1, 'Season 1', 25], [2, 'Season 2', 12]]);
  assert.deepEqual(split[1].episodes[0], { n: 1, name: 'Ep 26', airDate: '2026-01-26', runtime: 24, tmdb: { s: 1, e: 26 } });
  assert.deepEqual(split[1].episodes[11].tmdb, { s: 1, e: 37 });

  // sub-groups that aren't plain "Season N" (cours, arcs, volumes) are not seasons
  assert.equal(seasonsFromGroup({ groups: [{ name: 'Cour 1', order: 0, episodes: [ep(1, 1, 0)] }] }, lumped), undefined);
  // nor is a split that doesn't hold exactly TMDB's regular episodes
  assert.equal(seasonsFromGroup({
    groups: [
      { name: 'Season 1', order: 0, episodes: range(1, 25).map((e) => ep(1, e, e - 1)) },
      { name: 'Season 2', order: 1, episodes: range(26, 30).map((e) => ep(1, e, e - 26)) },
    ],
  }, lumped), undefined);

  // Apothecary Diaries, as TMDB really returns it: 61 specials of its own, but the group's
  // Specials sub-group holds 50, so its 110 episodes can't be matched from the summary
  const apothecarySeasons = [{ season_number: 0, episode_count: 61 }, { season_number: 1, episode_count: 60 }];
  assert.equal(pickSeasonsGroup(apothecarySeasons, [
    { id: 'seasons', name: 'Seasons', group_count: 4, episode_count: 110 },
    { id: 'cours', name: 'Cours', group_count: 4, episode_count: 48 },
  ]), 'seasons');
  const specialsSub = { name: 'Specials', order: 0, episodes: range(1, 50).map((e) => ep(0, e, e - 1)) };
  const apothecary = seasonsFromGroup({
    groups: [
      specialsSub,
      { name: 'Season 1', order: 1, episodes: range(1, 24).map((e) => ep(1, e, e - 1)) },
      { name: 'Season 2', order: 2, episodes: range(25, 48).map((e) => ep(1, e, e - 25)) },
      { name: 'Season 3', order: 3, episodes: range(49, 60).map((e) => ep(1, e, e - 49)) },
    ],
  }, apothecarySeasons);
  assert.ok(apothecary);
  // specials come from TMDB's own season 0 instead, so their numbering never changes
  assert.deepEqual(apothecary.map((s) => [s.n, s.episodes.length]), [[1, 24], [2, 24], [3, 12]]);
  assert.deepEqual(apothecary[2].episodes[0].tmdb, { s: 1, e: 49 });
  // Bleach: TMDB's 366 + 50 episodes, split by a group whose seasons carry subtitles
  const bleachSeasons = [{ season_number: 1, episode_count: 366 }, { season_number: 2, episode_count: 50 }];
  const bleach = seasonsFromGroup({
    groups: [
      { name: 'Season 1: The Substitute', order: 1, episodes: range(1, 300).map((e) => ep(1, e, e - 1)) },
      { name: 'Season 2: The Entry', order: 2, episodes: range(301, 366).map((e) => ep(1, e, e - 301)) },
      { name: 'Season 17: Thousand-Year Blood War: The Blood Warfare', order: 3, episodes: range(1, 50).map((e) => ep(2, e, e - 1)) },
    ],
  }, bleachSeasons);
  assert.ok(bleach);
  assert.deepEqual(bleach.map((s) => [s.n, s.name, s.episodes.length]), [
    [1, 'Season 1: The Substitute', 300], [2, 'Season 2: The Entry', 66],
    [3, 'Season 17: Thousand-Year Blood War: The Blood Warfare', 50],
  ]);
  // a number with more after it but no separator is not a season name
  assert.equal(seasonsFromGroup({
    groups: [
      { name: 'Season 1 Part 1', order: 1, episodes: range(1, 300).map((e) => ep(1, e, e - 1)) },
      { name: 'Season 1 Part 2', order: 2, episodes: range(301, 366).map((e) => ep(1, e, e - 301)) },
      { name: 'Season 2', order: 3, episodes: range(1, 50).map((e) => ep(2, e, e - 1)) },
    ],
  }, bleachSeasons), undefined);

  // a specials sub-group alone doesn't make it a finer split
  assert.equal(seasonsFromGroup({
    groups: [specialsSub, { name: 'Season 1', order: 1, episodes: range(1, 60).map((e) => ep(1, e, e - 1)) }],
  }, apothecarySeasons), undefined);

  console.log('✓ episode group tests passed');
}

// ─── Show fetching: request rounds, group fallback, episode details cache ────
import { fetchEpisodeDetails, fetchFullItem, fetchSeasonDetails } from '../src/engine/tmdb.ts';
{
  type Show = { seasons: number[]; group?: 'ok' | 'fails' };
  const requests: string[] = [];
  let shows: Record<number, Show> = {};
  let releaseGroup: () => void = () => {};
  const seasonJson = (n: number) => ({
    season_number: n,
    name: n === 0 ? 'Specials' : `Season ${n}`,
    episodes: [1, 2, 3, 4].map((e) => ({ episode_number: e, name: `E${e}`, overview: `S${n}E${e} synopsis`, still_path: `/s${n}e${e}.jpg` })),
  });
  globalThis.fetch = (async (input: string | URL | Request) => {
    const q = new URL(String(input), 'http://app').searchParams;
    const path = q.get('path')!;
    const append = q.get('append_to_response');
    requests.push(append ? `${path}?${append}` : path);
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    const id = Number(path.match(/^\/tv\/(\d+)/)?.[1]);
    if (path.startsWith('/tv/episode_group/')) {
      await new Promise<void>((r) => (releaseGroup = r));
      if (shows[1]?.group === 'fails') return new Response('{}', { status: 500 });
      return ok({ groups: [
        { name: 'Season 1', order: 1, episodes: [1, 2].map((e, i) => ({ season_number: 1, episode_number: e, order: i, name: `E${e}` })) },
        { name: 'Season 2', order: 2, episodes: [3, 4].map((e, i) => ({ season_number: 1, episode_number: e, order: i, name: `E${e}` })) },
      ] });
    }
    const seasonPath = path.match(/\/season\/(\d+)$/);
    if (seasonPath) return ok(seasonJson(Number(seasonPath[1])));
    if (append?.startsWith('season/')) {
      return ok(Object.fromEntries(append.split(',').map((k) => [k, seasonJson(Number(k.slice(7)))])));
    }
    const show = shows[id];
    return ok({
      id, name: 'Show',
      seasons: show.seasons.map((n) => ({ season_number: n, name: `Season ${n}`, episode_count: 4 })),
      episode_groups: { results: show.group ? [{ id: 'a'.repeat(24), name: 'Seasons', group_count: 2, episode_count: 4 }] : [] },
    });
  }) as typeof fetch;

  // 25 seasons: the show, then three appended season requests of at most 10, never one request per season
  shows = { 2: { seasons: Array.from({ length: 25 }, (_, i) => i) } };
  const big = await fetchFullItem('tv', 2);
  assert.deepEqual(big.seasons!.map((s) => s.n), Array.from({ length: 25 }, (_, i) => i));
  assert.equal(requests.length, 4);
  const batches = requests.filter((r) => r.startsWith('/tv/2?season/'));
  assert.deepEqual(batches.map((r) => r.split(',').length), [10, 10, 5]);
  assert.ok(requests.every((r) => !r.includes('/season/')));

  // A split group: TMDB's seasons are requested while the group is still loading, then specials + the split are used
  requests.length = 0;
  shows = { 1: { seasons: [0, 1], group: 'ok' } };
  const pending = fetchFullItem('tv', 1);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(requests.includes('/tv/1?season/0,season/1'), 'seasons requested before the group answered');
  releaseGroup();
  const split = await pending;
  assert.deepEqual(split.seasons!.map((s) => `${s.n}:${s.episodes.length}`), ['0:4', '1:2', '2:2']);
  assert.deepEqual(split.seasons![2].episodes[0].tmdb, { s: 1, e: 3 });

  // Episode details come from the seasons already fetched: no more requests
  requests.length = 0;
  assert.equal((await fetchEpisodeDetails(1, 1, 3)).overview, 'S1E3 synopsis');
  assert.equal((await fetchEpisodeDetails(1, 1, 3)).stillPath, '/s1e3.jpg');
  assert.equal((await fetchEpisodeDetails(1, 1, 99)).overview, '');
  assert.equal(requests.length, 0);

  // A failed group falls back to TMDB's own seasons instead of failing the whole show
  shows = { 1: { seasons: [0, 1], group: 'fails' } };
  const fallback = fetchFullItem('tv', 1);
  await new Promise((r) => setTimeout(r, 10));
  releaseGroup();
  assert.deepEqual((await fallback).seasons!.map((s) => `${s.n}:${s.episodes.length}`), ['0:4', '1:4']);

  // An uncached season is fetched once, however many callers ask
  requests.length = 0;
  await Promise.all([fetchSeasonDetails(7, 3), fetchSeasonDetails(7, 3)]);
  await fetchEpisodeDetails(7, 3, 1);
  assert.deepEqual(requests, ['/tv/7/season/3']);

  console.log('✓ show fetching tests passed');
}

// ─── Explore: taste profile, ranking and rows ───────────────────────────────
{
  const { buildTaste, discoverRows, liking, loadExplore, rankRecommendations, unseen } = await import('../src/engine/explore.ts');
  const title = (id: number, over: Partial<MediaItem> = {}): MediaItem => ({
    id: `tv-${id}`, tmdbId: id, type: 'tv', isAnime: false, title: `Show ${id}`, overview: '',
    genres: [], status: 'plan', rating: 0, note: '', addedAt: id, ...over,
  });
  const result = (tmdbId: number, type: 'tv' | 'movie' = 'tv') => ({ tmdbId, type, title: `R${tmdbId}`, overview: '', isAnime: false });

  // dropped counts against, a rating beats a feeling, a feeling beats status alone
  assert.equal(liking(title(1, { status: 'dropped', rating: 5 })), -1);
  assert.equal(liking(title(1, { rating: 4, emotion: 'meh' })), 0.6);
  assert.equal(liking(title(1, { emotion: 'loved' })), 0.6);
  assert.equal(liking(title(1, { emotion: 'angry' })), -0.4);
  assert.ok(liking(title(1, { status: 'completed' })) > liking(title(1, { status: 'plan' })));

  const library = [
    title(1, { rating: 5, genres: ['Mystery', 'Drama'] }),
    title(2, { rating: 4, genres: ['Sci-Fi & Fantasy'] }),
    title(3, { rating: 3, genres: ['Comedy'] }),
    title(4, { status: 'dropped', genres: ['Comedy', 'Reality'] }),
    title(5, { emotion: 'loved', isAnime: true, genres: ['Animation', 'Action & Adventure'] }),
    { ...title(6, { rating: 5, genres: ['Thriller'] }), id: 'movie-6', type: 'movie' as const },
  ];

  // seeds: this kind only, 4 stars or a good feeling, best first and newest first on a tie
  const shows = buildTaste(library, 'shows');
  assert.deepEqual(shows.seeds.map((s) => s.tmdbId), [1, 5, 2]);
  assert.deepEqual(buildTaste(library, 'movies').seeds.map((s) => s.tmdbId), [6]);

  // genres: names TMDB's TV list doesn't have are skipped, Animation is left to the anime row,
  // a dropped title pulls its genre below zero, and Science Fiction / Fantasy share one TV id
  const names = shows.genres.map((g) => g.name);
  assert.equal(names[0], 'Mystery');
  assert.ok(!names.includes('Thriller') && !names.includes('Animation') && !names.includes('Comedy'));
  assert.equal(shows.genres.filter((g) => g.id === 10765).length, 1);
  assert.ok(buildTaste(library, 'movies').genres.some((g) => g.name === 'Thriller' && g.id === 53));

  // a title several seeds recommend outranks one only a single seed does
  const ranked = rankRecommendations([
    { weight: 1, results: [result(10), result(11), result(12)] },
    { weight: 0.6, results: [result(12), result(13)] },
  ]);
  assert.equal(ranked[0].tmdbId, 12);
  assert.equal(ranked.length, 4);

  // rows: anime only once anime adds up; Coming soon starts tomorrow; shows filter out talk and reality
  assert.ok(!discoverRows(shows, 'shows', '2026-12-13').some((r) => r.id === 'anime'));
  const animeFan = buildTaste([...library, title(7, { rating: 5, isAnime: true })], 'shows');
  const rows = discoverRows(animeFan, 'shows', '2026-12-31');
  assert.deepEqual(rows.map((r) => r.id), ['anime', 'genre-9648', 'genre-18', 'soon', 'top']);
  const soon = rows.find((r) => r.id === 'soon')!.params;
  assert.equal(soon['first_air_date.gte'], '2027-01-01');
  assert.equal(soon['first_air_date.lte'], '2027-04-30');
  assert.equal(soon.with_genres.split('|').length, 3);
  assert.match(soon.without_genres, /10767/);
  const movieRows = discoverRows(buildTaste(library, 'movies'), 'movies', '2026-12-13');
  assert.ok('primary_release_date.gte' in movieRows.find((r) => r.id === 'soon')!.params);
  assert.ok(movieRows.every((r) => !('without_genres' in r.params)));

  // an empty library still gets Coming soon and Highly rated, unfiltered by genre
  const fresh = discoverRows(buildTaste([], 'shows'), 'shows', '2026-12-13');
  assert.deepEqual(fresh.map((r) => r.id), ['soon', 'top']);
  assert.ok(fresh.every((r) => !('with_genres' in r.params)));

  // the library, dismissed titles and repeats are hidden
  assert.deepEqual(
    unseen([result(1), result(2), result(3), result(3), result(4, 'movie')], (id) => id === 'tv-1', [{ id: 'tv-2', title: 'x', at: 1 }])
      .map((r) => `${r.type}-${r.tmdbId}`),
    ['tv-3', 'movie-4'],
  );

  // loading: one failing row shows its error, the rest still load
  const asked: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const path = new URL(String(input), 'http://x').searchParams.get('path')!;
    asked.push(path);
    if (path === '/tv/2/recommendations') return new Response('{}', { status: 500 });
    if (path === '/discover/tv' && String(input).includes('vote_average.desc')) return new Response('{}', { status: 500 });
    const id = path.startsWith('/tv/') ? Number(path.split('/')[2]) * 100 : 1;
    return Response.json({ results: [{ id, name: `T${id}`, vote_average: 8.4 }] });
  }) as typeof fetch;
  const sections = await loadExplore(shows, 'shows', '2026-12-13');
  assert.deepEqual(sections.map((s) => s.id), ['for-you', 'genre-9648', 'genre-18', 'soon', 'top']);
  assert.deepEqual(sections[0].results.map((r) => r.tmdbId), [100, 500]);
  assert.equal(sections[0].results[0].voteAverage, 8.4);
  assert.ok(sections.find((s) => s.id === 'top')!.error);
  assert.equal(asked.filter((p) => p.endsWith('/recommendations')).length, 3);

  // no seeds: no For you row, and no recommendation requests
  asked.length = 0;
  assert.ok(!(await loadExplore(buildTaste([], 'shows'), 'shows', '2026-12-13')).some((s) => s.id === 'for-you'));
  assert.ok(!asked.some((p) => p.endsWith('/recommendations')));

  console.log('✓ explore tests passed');
}
