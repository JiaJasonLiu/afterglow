import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Check, ChevronDown, ChevronLeft, Loader2, Play, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { useStore } from '../hooks/useStore.ts';
import {
  addItem,
  checkInNext,
  hasItem,
  markSeason,
  markWatched,
  fillReleaseDate,
  refreshItem,
  removeItem,
  setEmotion,
  setEpisodeEmotion,
  setNote,
  setRating,
  setStatus,
  toggleEpisode,
  toggleMovieWatched,
} from '../engine/store.ts';
import {
  airedEpisodes,
  earlierUnwatched,
  emotionById,
  epKey,
  countableEpisodes,
  hasAired,
  hasPremiered,
  isFullyWatched,
  isOut,
  isReleased,
  nextEpisode,
  progressOf,
  shortSeasonName,
  totalCount,
  watchedCount,
  type EmotionId,
  type EpisodeInfo,
  type MediaItem,
  type MediaType,
  type WatchStatus,
} from '../engine/types.ts';
import { fetchEpisodeDetails, fetchFullItem, fetchSeasonDetails, IMG, type EpisodeDetails, type SearchResult } from '../engine/tmdb.ts';
import { localToday } from '../engine/schedule.ts';
import { EmotionPicker, EmotionPopSheet, Poster, ProgressBar, Sheet, Skeleton, StarRating, STATUS_LABEL } from './ui.tsx';

const STATUS_ORDER: WatchStatus[] = ['plan', 'watching', 'completed', 'onhold', 'dropped'];

function airLabel(airDate: string | undefined, today: string): string {
  if (!airDate) return 'TBA';
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (airDate === localToday(tomorrow)) return 'Tomorrow';
  const [y, m, d] = airDate.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: 'short', day: 'numeric', month: 'short', year: y === +today.slice(0, 4) ? undefined : 'numeric',
  });
}

function seasonSummary(done: number, total: number, toAir: number): string {
  const upcoming = toAir > 0 ? ` · ${toAir} to air` : '';
  if (done > 0) return `${done}/${total} watched${upcoming}`;
  if (toAir === 0) return `${total} episode${total === 1 ? '' : 's'}`;
  if (toAir === total) return `${toAir} to air`;
  return `${total - toAir} aired${upcoming}`;
}

function SeasonBlock({
  item, seasonN, beforeChange,
}: { item: MediaItem; seasonN: number; beforeChange?: () => void }) {
  const season = item.seasons?.find((s) => s.n === seasonN);
  const [open, setOpen] = useState(false);
  const [pendingEmotion, setPendingEmotion] = useState<{ ep: number; name: string } | null>(null);
  // ep set = ticking one episode; unset = ticking the whole season
  const [catchUp, setCatchUp] = useState<{ ep?: EpisodeInfo; earlier: { season: number; ep: EpisodeInfo }[] } | null>(null);
  const [viewing, setViewing] = useState<EpisodeInfo | null>(null);

  // Warm the episode sheet: one request per TMDB season, kept for the session
  useEffect(() => {
    if (!open || !season) return;
    for (const s of new Set(season.episodes.map((ep) => ep.tmdb?.s ?? season.n))) {
      fetchSeasonDetails(item.tmdbId, s).catch(() => {});
    }
  }, [open, season, item.tmdbId]);

  if (!season) return null;

  const w = item.watched ?? {};
  const done = season.episodes.filter((ep) => w[epKey(season.n, ep.n)]).length;
  const today = localToday();
  const aired = airedEpisodes(season, today);
  const toAir = season.episodes.length - aired.length;
  const allDone = aired.length > 0 && aired.every((ep) => w[epKey(season.n, ep.n)]);

  const markEpisode = (ep: EpisodeInfo, earlier: { season: number; ep: EpisodeInfo }[]) => {
    beforeChange?.();
    markWatched(item.id, [...earlier.map((e) => ({ season: e.season, episode: e.ep.n })), { season: season.n, episode: ep.n }]);
    setPendingEmotion({ ep: ep.n, name: `S${season.n}E${ep.n} · ${ep.name}` });
  };

  const markWholeSeason = (earlier: { season: number; ep: EpisodeInfo }[]) => {
    beforeChange?.();
    markWatched(item.id, [
      ...earlier.map((e) => ({ season: e.season, episode: e.ep.n })),
      ...aired.map((ep) => ({ season: season.n, episode: ep.n })),
    ]);
  };

  const toggle = (ep: EpisodeInfo) => {
    if (w[epKey(season.n, ep.n)]) {
      beforeChange?.();
      toggleEpisode(item.id, season.n, ep.n);
      return;
    }
    if (!hasAired(ep, today)) return;
    const earlier = earlierUnwatched(item, season.n, ep.n);
    if (earlier.length > 0) setCatchUp({ ep, earlier });
    else markEpisode(ep, []);
  };

  const resolveCatchUp = (withEarlier: boolean) => {
    if (!catchUp) return;
    const earlier = withEarlier ? catchUp.earlier : [];
    if (catchUp.ep) markEpisode(catchUp.ep, earlier);
    else markWholeSeason(earlier);
    setCatchUp(null);
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-panel">
      <div className="relative flex items-center gap-3 p-3.5">
        {/* covers the whole header; the tick sits above it, since a button can't hold another button */}
        <button onClick={() => setOpen(!open)} aria-expanded={open} className="min-w-0 flex-1 text-left after:absolute after:inset-0">
          <p className="truncate font-semibold">{shortSeasonName(season.name)}</p>
          <p className="font-mono text-[11px] text-dim">
            {seasonSummary(done, season.episodes.length, toAir)}
          </p>
        </button>
        <button
          onClick={() => {
            if (allDone) {
              beforeChange?.();
              markSeason(item.id, season.n, false);
              return;
            }
            const earlier = earlierUnwatched(item, season.n, Math.min(...season.episodes.map((ep) => ep.n)));
            if (earlier.length > 0) setCatchUp({ earlier });
            else markWholeSeason([]);
          }}
          disabled={aired.length === 0}
          aria-label={allDone ? 'Unmark season' : 'Mark season watched'}
          className={`relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition-colors disabled:opacity-30 ${
            allDone ? 'glow-gradient border-transparent text-ink' : 'border-line text-dim'
          }`}
        >
          <Check size={16} />
        </button>
        <ChevronDown size={18} className={`shrink-0 text-dim transition-transform ${open ? 'rotate-180' : ''}`} />
      </div>

      {open && (
        <div className="border-t border-line">
          {season.episodes.map((ep) => {
            const checkIn = w[epKey(season.n, ep.n)];
            const upcoming = !checkIn && !hasAired(ep, today);
            return (
              <div key={ep.n} className="flex items-center gap-3 border-b border-line/50 px-3.5 py-2.5 last:border-b-0">
                <button
                  onClick={() => toggle(ep)}
                  disabled={upcoming}
                  aria-label={checkIn ? 'Unmark episode' : 'Mark episode watched'}
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition-transform active:scale-90 ${
                    checkIn ? 'glow-gradient border-transparent text-ink' : `border-line text-dim ${upcoming ? 'border-dashed opacity-50' : ''}`
                  }`}
                >
                  <Check size={14} />
                </button>
                <button onClick={() => setViewing(ep)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                  <p className={`min-w-0 flex-1 truncate text-sm ${checkIn || upcoming ? 'text-dim' : ''}`}>
                    <span className="font-mono text-[11px] text-dim">E{ep.n}</span> {ep.name}
                  </p>
                  {upcoming && (
                    <span className="flex shrink-0 items-center gap-1 font-mono text-[11px] text-dim">
                      <CalendarClock size={12} />
                      {airLabel(ep.airDate, today)}
                    </span>
                  )}
                  {checkIn?.emotion && <span className="text-base">{emotionById(checkIn.emotion).emoji}</span>}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {viewing && (
        <EpisodeSheet
          item={item}
          seasonN={season.n}
          ep={viewing}
          upcoming={!hasAired(viewing, today)}
          onToggle={() => toggle(viewing)}
          onClose={() => setViewing(null)}
        />
      )}

      {catchUp && (
        <CatchUpSheet
          target={catchUp.ep ? `S${season.n}E${catchUp.ep.n}` : shortSeasonName(season.name)}
          earlier={catchUp.earlier}
          justThis={catchUp.ep ? 'Just this episode' : 'Just this season'}
          onAnswer={resolveCatchUp}
          onCancel={() => setCatchUp(null)}
        />
      )}

      {pendingEmotion && (
        <EmotionPopSheet
          title={pendingEmotion.name}
          onPick={(e: EmotionId) => {
            setEpisodeEmotion(item.id, season.n, pendingEmotion.ep, e);
            setPendingEmotion(null);
          }}
          onSkip={() => setPendingEmotion(null)}
        />
      )}
    </div>
  );
}

function EpisodeSheet({
  item, seasonN, ep, upcoming, onToggle, onClose,
}: {
  item: MediaItem;
  seasonN: number;
  ep: EpisodeInfo;
  upcoming: boolean;
  onToggle: () => void;
  onClose: () => void;
}) {
  const [details, setDetails] = useState<EpisodeDetails | null>(null);
  const [error, setError] = useState('');
  const [stillLoaded, setStillLoaded] = useState(false);
  const checkIn = item.watched?.[epKey(seasonN, ep.n)];

  useEffect(() => {
    let cancelled = false;
    fetchEpisodeDetails(item.tmdbId, ep.tmdb?.s ?? seasonN, ep.tmdb?.e ?? ep.n)
      .then((d) => !cancelled && setDetails(d))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : 'Couldn’t load this episode'));
    return () => { cancelled = true; };
  }, [item.tmdbId, seasonN, ep.n, ep.tmdb?.s, ep.tmdb?.e]);

  const meta = [
    ep.airDate && new Date(`${ep.airDate}T00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }),
    ep.runtime && `${ep.runtime} min`,
    details?.voteAverage && `★ ${details.voteAverage.toFixed(1)}`,
  ].filter(Boolean).join(' · ');

  return (
    <Sheet
      label={`S${seasonN}E${ep.n} ${ep.name}`}
      onClose={onClose}
      tall
      className="flex flex-col overflow-hidden rounded-t-3xl border border-b-0 border-line bg-panel shadow-2xl"
    >
      <div className="relative aspect-video w-full shrink-0 overflow-hidden bg-panel-2">
        {/* same URL as the detail header, so it's already cached and shows instantly while the still loads */}
        {item.backdropPath ? (
          <img src={IMG(item.backdropPath, 'w780')} alt="" className="absolute inset-0 h-full w-full scale-105 object-cover opacity-50 blur-sm" />
        ) : (
          !stillLoaded && <div className="absolute inset-0 motion-safe:animate-pulse bg-line/40" />
        )}
        {details?.stillPath && (
          <img
            src={IMG(details.stillPath, 'w780')}
            alt=""
            onLoad={() => setStillLoaded(true)}
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${stillLoaded ? 'opacity-100' : 'opacity-0'}`}
          />
        )}
        <div className="absolute inset-0 bg-linear-to-t from-panel via-transparent to-transparent" />
        <button
          onClick={onClose}
          aria-label="Close"
          className="absolute top-3 right-3 flex h-9 w-9 items-center justify-center rounded-full bg-ink/60 backdrop-blur-sm"
        >
          <X size={18} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto overscroll-contain px-5 pb-4">
        <p className="font-mono text-[11px] tracking-[0.2em] text-dim uppercase">
          {item.title} · S{seasonN}E{ep.n}
        </p>
        <h2 className="mt-1 text-xl leading-tight font-bold">{ep.name}</h2>
        {meta && <p className="mt-1 font-mono text-[11px] text-dim">{meta}</p>}
        {checkIn?.emotion && (
          <p className="mt-3 text-sm text-dim">
            {emotionById(checkIn.emotion).emoji} {emotionById(checkIn.emotion).label}
          </p>
        )}
        {error || details ? (
          <p className="mt-4 text-sm leading-relaxed text-dim">{error || details?.overview || 'No synopsis yet.'}</p>
        ) : (
          <div role="status" aria-label="Loading synopsis" className="mt-5 flex flex-col gap-2.5">
            {['w-full', 'w-11/12', 'w-4/5', 'w-3/5'].map((w) => (
              <Skeleton key={w} className={`h-3 rounded-full ${w}`} />
            ))}
          </div>
        )}
      </div>

      <div className="shrink-0 border-t border-line p-4">
        <button
          onClick={onToggle}
          disabled={!checkIn && upcoming}
          className={`flex w-full items-center justify-center gap-2 rounded-2xl py-3.5 font-bold transition-transform active:scale-[0.98] ${
            checkIn || upcoming ? 'border border-line text-dim' : 'glow-gradient text-ink'
          }`}
        >
          <Check size={18} />
          {checkIn ? `Watched ${new Date(checkIn.at).toLocaleDateString()}` : upcoming ? 'Not aired yet' : 'Mark watched'}
        </button>
      </div>
    </Sheet>
  );
}

function CatchUpSheet({
  target, earlier, justThis, onAnswer, onCancel,
}: {
  target: string;
  earlier: { season: number; ep: EpisodeInfo }[];
  justThis: string;
  onAnswer: (withEarlier: boolean) => void;
  onCancel: () => void;
}) {
  const first = earlier[0];
  const last = earlier[earlier.length - 1];
  const range = earlier.length === 1
    ? `S${first.season}E${first.ep.n}`
    : `S${first.season}E${first.ep.n} – S${last.season}E${last.ep.n}`;

  return (
    <Sheet label={`Watched everything before ${target}?`} onClose={onCancel} className="rounded-3xl border border-line bg-panel p-5 shadow-2xl">
      <p className="text-center text-lg font-semibold">Watched everything before {target}?</p>
      <p className="mt-1 text-center text-sm text-dim">
        {earlier.length} earlier episode{earlier.length === 1 ? ' isn’t' : 's aren’t'} marked watched ({range}).
      </p>
      <div className="mt-4 flex flex-col gap-2">
        <button onClick={() => onAnswer(true)} className="glow-gradient rounded-xl py-3 font-bold text-ink">
          Yes, mark {earlier.length === 1 ? 'it' : `all ${earlier.length}`} watched
        </button>
        <button onClick={() => onAnswer(false)} className="rounded-xl border border-line py-3 font-semibold text-dim">
          {justThis}
        </button>
      </div>
    </Sheet>
  );
}

function StatusSheet({
  item, out, onPick, onClose,
}: { item: MediaItem; out: boolean; onPick: (s: WatchStatus) => void; onClose: () => void }) {
  const { title, status: current } = item;
  const movie = item.type === 'movie';
  const done = isFullyWatched(item);
  return (
    <Sheet label={`Status for ${title}`} onClose={onClose} className="rounded-3xl border border-line bg-panel p-5 shadow-2xl">
      <p className="text-center text-xs font-semibold tracking-[0.2em] text-dim uppercase">Status</p>
      <p className="mt-1 text-center text-lg font-semibold">{title}</p>
      <div className="mt-4 flex flex-col gap-2">
        {STATUS_ORDER.map((s) => {
          const automatic = s === 'completed';
          const tooSoon = !done && s === 'watching' && !out;
          // Completed and fully watched go together: one can't be picked without the other
          const unavailable = automatic !== done || tooSoon;
          return (
            <button
              key={s}
              onClick={() => onPick(s)}
              disabled={unavailable}
              aria-pressed={s === current}
              className={`flex items-center justify-between rounded-xl border px-4 py-3 text-left font-semibold ${
                s === current ? 'glow-gradient border-transparent text-ink' : 'border-line text-dim'
              } ${unavailable && s !== current ? 'opacity-50' : ''}`}
            >
              <span>
                {STATUS_LABEL[s]}
                {automatic && !done && (
                  <span className="block text-xs font-normal">
                    {movie ? 'Set when you mark it watched' : 'Set when you’ve watched every episode'}
                  </span>
                )}
                {tooSoon && <span className="block text-xs font-normal">Available once it’s released</span>}
              </span>
              {s === current && <Check size={16} />}
            </button>
          );
        })}
      </div>
      {done && (
        <p className="mt-3 text-center text-xs text-dim">
          {movie ? 'You’ve watched it' : 'You’ve watched every episode'}, so it’s Completed. Unmark {movie ? 'it' : 'an episode'} to
          choose another status.
        </p>
      )}
    </Sheet>
  );
}

function NotReleased({ when }: { when: string }) {
  return (
    <>
      <p className="font-mono text-[11px] tracking-[0.2em] text-dim uppercase">Not released yet</p>
      <p className="mt-2 font-semibold">{when}</p>
    </>
  );
}

function ProgressCard({ item }: { item: MediaItem }) {
  const [pending, setPending] = useState<{ season: number; episode: number; name: string } | null>(null);
  const next = useMemo(() => nextEpisode(item), [item]);
  const progress = progressOf(item);
  const today = localToday();
  const premiered = hasPremiered(item, today);
  const nextAired = !!next && hasAired(next.ep, today);

  const checkIn = () => {
    const result = checkInNext(item.id);
    if (result) setPending(result);
  };

  return (
    <>
      <div className="rounded-3xl border border-line bg-panel p-4">
        {!premiered ? (
          <NotReleased when={`Premieres ${airLabel(countableEpisodes(item)[0]?.ep.airDate, today)}`} />
        ) : (
          <>
            <div className="flex items-center justify-between">
              <p className="font-mono text-[11px] tracking-[0.2em] text-dim uppercase">Progress</p>
              <p className="font-mono text-[11px] text-dim">
                {watchedCount(item)}/{totalCount(item)} eps
              </p>
            </div>
            <ProgressBar value={progress} className="mt-2 h-1.5" />
          </>
        )}
        {!premiered ? null : next ? (
          <button
            onClick={checkIn}
            disabled={!nextAired}
            className={`mt-4 flex w-full items-center justify-center gap-2 rounded-2xl py-3.5 font-bold transition-transform active:scale-[0.98] ${
              nextAired ? 'glow-gradient text-ink' : 'border border-line text-dim'
            }`}
          >
            <Play size={18} fill="currentColor" />
            <span>
              {nextAired ? `Mark S${next.season}E${next.ep.n} watched` : `S${next.season}E${next.ep.n} airs ${airLabel(next.ep.airDate, today)}`}
            </span>
          </button>
        ) : totalCount(item) > 0 ? (
          <p className="glow-text mt-4 text-center font-semibold">You're all caught up ✦</p>
        ) : null}
        {next && premiered && <p className="mt-2 truncate text-center text-xs text-dim">{next.ep.name}</p>}
      </div>
      {pending && (
        <EmotionPopSheet
          title={`S${pending.season}E${pending.episode} · ${pending.name}`}
          onPick={(e) => {
            setEpisodeEmotion(item.id, pending.season, pending.episode, e);
            setPending(null);
          }}
          onSkip={() => setPending(null)}
        />
      )}
    </>
  );
}

type FullItem = Awaited<ReturnType<typeof fetchFullItem>>;

// Kept for the session so reopening a title that isn't in the library doesn't refetch it and every season
const fullCache = new Map<string, Promise<FullItem>>();

function loadFull(type: MediaType, tmdbId: number): Promise<FullItem> {
  const key = `${type}-${tmdbId}`;
  let p = fullCache.get(key);
  if (!p) {
    p = fetchFullItem(type, tmdbId);
    p.catch(() => fullCache.delete(key));
    fullCache.set(key, p);
  }
  return p;
}

// With `preview` it can show a title that isn't in the library yet, so adding it happens in place
export function DetailScreen({ id, preview, onBack }: { id: string; preview?: SearchResult; onBack: () => void }) {
  const { items, posterUrls } = useStore();
  const item: MediaItem | undefined = items[id];
  const [full, setFull] = useState<FullItem | null>(null);
  const [loadError, setLoadError] = useState('');
  const [backdropLoaded, setBackdropLoaded] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pickingStatus, setPickingStatus] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshMsg, setRefreshMsg] = useState('');
  const inLibrary = Boolean(item);

  useEffect(() => {
    fillReleaseDate(id).catch(() => {});
  }, [id]);

  useEffect(() => {
    if (inLibrary || !preview) return;
    let live = true;
    loadFull(preview.type, preview.tmdbId)
      .then((f) => live && setFull(f))
      .catch((e: unknown) => live && setLoadError(e instanceof Error ? e.message : 'Could not load this title.'));
    return () => {
      live = false;
    };
  }, [inLibrary, preview?.type, preview?.tmdbId]);

  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshMsg('');
    try {
      const added = await refreshItem(id);
      setRefreshMsg(added > 0 ? `+${added} new episode${added === 1 ? '' : 's'}` : 'Up to date');
    } catch (e) {
      setRefreshMsg(e instanceof Error ? e.message : 'Refresh failed');
    } finally {
      setRefreshing(false);
      setTimeout(() => setRefreshMsg(''), 2500);
    }
  };

  const shown = item ?? full ?? preview;
  if (!shown) return null;
  const details = item ?? full;
  const loading = !details && !loadError;
  const today = localToday();
  const unreleased = item?.type === 'movie' && !item.watchedAt && !isReleased(item, today);
  const glow = item?.emotion ? emotionById(item.emotion).color : '#FFB454';
  const overview = details?.overview || shown.overview;

  const add = () => {
    if (full && !hasItem(full.type, full.tmdbId)) addItem(full);
  };
  // until it's added, the fetched details stand in as an unwatched item
  const seasonsItem: MediaItem | undefined = item ?? (full ? { ...full, status: 'plan', rating: 0, note: '', addedAt: 0 } : undefined);
  const seasons = seasonsItem?.seasons?.filter((s) => s.episodes.length > 0) ?? [];
  const regular = seasons.filter((s) => s.n > 0);
  const episodeCount = regular.reduce((sum, s) => sum + s.episodes.length, 0);

  return (
    <div className="pb-28">
      {/* backdrop header */}
      <div className="relative h-52 w-full overflow-hidden">
        {/* the list already loaded this poster, so it shows at once while the details and backdrop load */}
        {!inLibrary && preview?.posterPath && !backdropLoaded && (
          <img
            src={IMG(preview.posterPath)}
            alt=""
            className={`absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-xl ${loading ? 'motion-safe:animate-pulse' : ''}`}
          />
        )}
        {details?.backdropPath ? (
          <img
            src={IMG(details.backdropPath, 'w780')}
            alt=""
            onLoad={() => setBackdropLoaded(true)}
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${
              inLibrary || backdropLoaded ? 'opacity-60' : 'opacity-0'
            }`}
          />
        ) : (
          !(preview?.posterPath && !inLibrary) && (
            <div className="h-full w-full" style={{ background: `radial-gradient(circle at 30% 20%, ${glow}33, transparent 70%)` }} />
          )
        )}
        <div className="absolute inset-0 bg-linear-to-t from-ink via-ink/40 to-transparent" />
        <button
          onClick={onBack}
          aria-label="Back"
          className="absolute top-4 left-4 flex h-10 w-10 items-center justify-center rounded-full bg-ink/60 backdrop-blur-sm"
        >
          <ChevronLeft size={22} />
        </button>
        {item && (
          <div className="absolute top-4 right-4 flex items-center gap-2">
            {refreshMsg && (
              <span className="animate-pop-in rounded-full bg-ink/70 px-3 py-1.5 text-xs font-semibold text-ember backdrop-blur-sm">
                {refreshMsg}
              </span>
            )}
            <button
              onClick={() => void refresh()}
              aria-label="Check for new episodes"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-ink/60 text-dim backdrop-blur-sm"
            >
              <RefreshCw size={18} className={refreshing ? 'animate-spin text-ember' : ''} />
            </button>
            <button
              onClick={() => setConfirmDelete(true)}
              aria-label="Remove from library"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-ink/60 text-dim backdrop-blur-sm"
            >
              <Trash2 size={18} />
            </button>
          </div>
        )}
      </div>

      <div className="relative -mt-16 flex items-end gap-4 px-4">
        <Poster item={shown} posterUrl={posterUrls[id]} className="h-36 w-24 shrink-0 rounded-xl border border-line shadow-xl" />
        <div className="min-w-0 pb-1">
          <h1 className="text-xl leading-tight font-bold">{shown.title}</h1>
          <p className="mt-1 font-mono text-[11px] text-dim">
            {[shown.isAnime ? 'Anime' : shown.type === 'tv' ? 'TV' : 'Movie', shown.year, ...(details?.genres.slice(0, 2) ?? [])]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
      </div>

      <div className="mt-5 flex flex-col gap-5 px-4">
        {item ? (
          <>
            {/* status row */}
            <button
              onClick={() => setPickingStatus(true)}
              aria-haspopup="dialog"
              className="glow-gradient animate-pop-in flex items-center gap-1 self-start rounded-full px-3.5 py-1.5 text-xs font-semibold text-ink"
            >
              {STATUS_LABEL[item.status]}
              <ChevronDown size={14} />
            </button>
            {pickingStatus && (
              <StatusSheet
                item={item}
                out={isOut(item, today)}
                onPick={(s) => { setStatus(id, s); setPickingStatus(false); }}
                onClose={() => setPickingStatus(false)}
              />
            )}

            {/* the check-in loop */}
            {item.type === 'tv' ? (
              <ProgressCard item={item} />
            ) : unreleased ? (
              <div className="rounded-3xl border border-line bg-panel p-4">
                <NotReleased when={`Releases ${airLabel(item.releaseDate, today)}`} />
              </div>
            ) : (
              <button
                onClick={() => toggleMovieWatched(id)}
                className={`flex w-full items-center justify-center gap-2 rounded-2xl py-3.5 font-bold transition-transform active:scale-[0.98] ${
                  item.watchedAt ? 'border border-line bg-panel text-dim' : 'glow-gradient text-ink'
                }`}
              >
                <Check size={18} />
                {item.watchedAt ? `Watched ${new Date(item.watchedAt).toLocaleDateString()}` : 'Mark as watched'}
              </button>
            )}
          </>
        ) : (
          <>
            <button
              onClick={add}
              disabled={!full}
              className={`flex w-full items-center justify-center gap-2 rounded-2xl py-3.5 font-bold transition-transform active:scale-[0.98] ${
                full ? 'glow-gradient text-ink' : 'border border-line bg-panel text-dim'
              }`}
            >
              {full ? <Plus size={18} /> : loadError ? null : <Loader2 size={18} className="animate-spin" />}
              {full ? 'Add to library' : loadError ? 'Unavailable' : 'Loading…'}
            </button>

            {loadError && <p className="text-sm text-rose">{loadError}</p>}

            {loading && (
              <div role="status" aria-label="Loading details" className="flex flex-col gap-5">
                <Skeleton className="mx-1 h-3 w-2/5 rounded-full" />
                {shown.type === 'tv' && (
                  <div className="flex flex-col gap-2.5">
                    <Skeleton className="mx-1 h-3 w-20 rounded-full" />
                    {[0, 1, 2].map((i) => (
                      <Skeleton key={i} className="h-[66px] rounded-2xl" />
                    ))}
                  </div>
                )}
              </div>
            )}

            {full && (full.type === 'tv' || full.runtime) && (
              <p className="px-1 font-mono text-[11px] text-dim">
                {full.type === 'tv'
                  ? `${regular.length} season${regular.length === 1 ? '' : 's'} · ${episodeCount} episode${episodeCount === 1 ? '' : 's'}${
                      full.airing?.status ? ` · ${full.airing.status}` : ''
                    }`
                  : `${full.runtime} min`}
              </p>
            )}
          </>
        )}

        {/* seasons: ticking an episode of a title that isn't in the library adds it first */}
        {seasonsItem && seasons.length > 0 && (
          <div className="flex flex-col gap-2.5">
            <p className="px-1 font-mono text-[11px] tracking-[0.2em] text-dim uppercase">Episodes</p>
            {seasons.map((s) => (
              <SeasonBlock key={s.n} item={seasonsItem} seasonN={s.n} beforeChange={item ? undefined : add} />
            ))}
          </div>
        )}

        {/* rating + feeling */}
        {item && (
          <div className="animate-pop-in rounded-3xl border border-line bg-panel p-4">
            <p className="font-mono text-[11px] tracking-[0.2em] text-dim uppercase">Your verdict</p>
            <div className="mt-3 flex justify-center">
              <StarRating value={item.rating} onChange={(v) => setRating(id, v)} />
            </div>
            <p className="mt-4 mb-2 text-sm font-semibold text-dim">Overall feeling</p>
            <EmotionPicker value={item.emotion} onPick={(e) => setEmotion(id, e)} />
            <textarea
              key={item.note}
              defaultValue={item.note}
              onBlur={(e) => setNote(id, e.target.value)}
              placeholder="How do you feel about it? Notes, hot takes, favorite arcs…"
              rows={3}
              className="mt-4 w-full resize-none rounded-xl border border-line bg-panel-2 p-3 text-sm outline-none placeholder:text-dim focus:border-ember"
            />
          </div>
        )}

        {overview && (
          <div className="px-1">
            <p className="font-mono text-[11px] tracking-[0.2em] text-dim uppercase">Synopsis</p>
            <p className="mt-2 text-sm leading-relaxed text-dim">{overview}</p>
          </div>
        )}
      </div>

      {confirmDelete && item && (
        <Sheet label={`Remove ${item.title}?`} onClose={() => setConfirmDelete(false)} className="rounded-3xl border border-line bg-panel p-5 shadow-2xl">
          <p className="text-lg font-semibold">Remove "{item.title}"?</p>
          <p className="mt-1 text-sm text-dim">Check-ins, rating, and notes for this title are deleted.</p>
          <div className="mt-4 flex gap-2">
            <button onClick={() => setConfirmDelete(false)} className="flex-1 rounded-xl border border-line py-2.5 font-semibold text-dim">
              Keep it
            </button>
            <button
              onClick={() => {
                setConfirmDelete(false);
                removeItem(id);
                // opened from search or Explore, it goes back to how it looked before it was added
                if (!preview) onBack();
              }}
              className="flex-1 rounded-xl bg-rose py-2.5 font-semibold text-ink"
            >
              Remove
            </button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
