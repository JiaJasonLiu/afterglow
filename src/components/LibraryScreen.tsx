import { useEffect, useMemo, useState } from 'react';
import { Check, Clapperboard, Pause, SlidersHorizontal, X, type LucideIcon } from 'lucide-react';
import { useStore } from '../hooks/useStore.ts';
import {
  emotionById,
  nextEpisode,
  progressOf,
  totalCount,
  watchedCount,
  type MediaItem,
  type WatchStatus,
} from '../engine/types.ts';
import { Poster, ProgressBar } from './ui.tsx';

type KindFilter = 'all' | 'tv' | 'anime' | 'movie';
type StatusFilter = 'all' | WatchStatus;

const KINDS: { id: KindFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'tv', label: 'TV' },
  { id: 'anime', label: 'Anime' },
  { id: 'movie', label: 'Movies' },
];

const STATUSES: { id: StatusFilter; label: string }[] = [
  { id: 'all', label: 'Everything' },
  { id: 'watching', label: 'Watching' },
  { id: 'plan', label: 'Watchlist' },
  { id: 'completed', label: 'Completed' },
  { id: 'onhold', label: 'On hold' },
  { id: 'dropped', label: 'Dropped' },
];

function matchesKind(item: MediaItem, kind: KindFilter): boolean {
  if (kind === 'all') return true;
  if (kind === 'anime') return item.isAnime;
  if (kind === 'tv') return item.type === 'tv' && !item.isAnime;
  return item.type === 'movie';
}

const DEFAULT_KIND: KindFilter = 'all';
const STATUS_BADGE: Partial<Record<WatchStatus, { label: string; icon: LucideIcon; className: string }>> = {
  completed: { label: 'Completed', icon: Check, className: 'bg-ember text-ink' },
  onhold: { label: 'On hold', icon: Pause, className: 'bg-cream text-ink' },
  dropped: { label: 'Dropped', icon: X, className: 'bg-ink/70 text-dim backdrop-blur-sm' },
};

const DEFAULT_STATUS: StatusFilter = 'watching';

const KIND_KEY = 'afterglow.library.kind';
const STATUS_KEY = 'afterglow.library.status';

function useSavedFilter<T extends string>(key: string, fallback: T, allowed: readonly { id: T }[]) {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(key);
      return allowed.some((o) => o.id === saved) ? (saved as T) : fallback;
    } catch {
      return fallback;
    }
  });
  const set = (next: T) => {
    setValue(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      // Private mode or full storage: the filter still works, it just won't be remembered.
    }
  };
  return [value, set] as const;
}

const matchesStatus = (item: MediaItem, status: StatusFilter) => status === 'all' || item.status === status;

function FilterOption({
  label, count, selected, onSelect,
}: { label: string; count: number; selected: boolean; onSelect: () => void }) {
  return (
    <button
      onClick={onSelect}
      aria-pressed={selected}
      className={`flex items-center justify-between rounded-2xl border px-4 py-3 text-left text-sm font-semibold transition-colors active:scale-[0.98] ${
        selected ? 'border-ember bg-ember/10 text-ember' : 'border-line bg-panel-2 text-cream'
      } ${count === 0 && !selected ? 'opacity-50' : ''}`}
    >
      <span>{label}</span>
      <span className={`font-mono text-xs ${selected ? 'text-ember' : 'text-dim'}`}>{count}</span>
    </button>
  );
}

function FilterSheet({
  items, kind, status, onKind, onStatus, onClose,
}: {
  items: MediaItem[];
  kind: KindFilter;
  status: StatusFilter;
  onKind: (k: KindFilter) => void;
  onStatus: (s: StatusFilter) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Each section's counts respect the other section's choice, so a number always matches what you'd see.
  const statusCount = (s: StatusFilter) => items.filter((it) => matchesKind(it, kind) && matchesStatus(it, s)).length;
  const kindCount = (k: KindFilter) => items.filter((it) => matchesStatus(it, status) && matchesKind(it, k)).length;
  const resultCount = items.filter((it) => matchesKind(it, kind) && matchesStatus(it, status)).length;
  const isDefault = kind === DEFAULT_KIND && status === DEFAULT_STATUS;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/70 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Filter library"
        className="animate-pop-in mx-3 mb-6 w-full max-w-md rounded-3xl border border-line bg-panel p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <p className="text-lg font-semibold">Filter</p>
          <button
            onClick={() => { onKind(DEFAULT_KIND); onStatus(DEFAULT_STATUS); }}
            disabled={isDefault}
            className="text-sm font-medium text-ember disabled:text-dim disabled:opacity-50"
          >
            Reset
          </button>
        </div>

        <p className="mt-4 text-xs font-semibold tracking-[0.2em] text-dim uppercase">Status</p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {STATUSES.map((s) => (
            <FilterOption
              key={s.id}
              label={s.label}
              count={statusCount(s.id)}
              selected={status === s.id}
              onSelect={() => onStatus(s.id)}
            />
          ))}
        </div>

        <p className="mt-5 text-xs font-semibold tracking-[0.2em] text-dim uppercase">Type</p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {KINDS.map((k) => (
            <FilterOption
              key={k.id}
              label={k.label}
              count={kindCount(k.id)}
              selected={kind === k.id}
              onSelect={() => onKind(k.id)}
            />
          ))}
        </div>

        <button onClick={onClose} className="glow-gradient mt-6 w-full rounded-full py-3 font-semibold text-ink">
          Show {resultCount} {resultCount === 1 ? 'title' : 'titles'}
        </button>
      </div>
    </div>
  );
}

function ActiveChip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <span className="flex shrink-0 items-center gap-1 rounded-full border border-ember/60 bg-ember/10 py-1 pr-1.5 pl-3 text-xs font-semibold text-ember">
      {label}
      <button onClick={onClear} aria-label={`Clear ${label} filter`} className="rounded-full p-0.5 active:scale-90">
        <X size={14} strokeWidth={2.5} />
      </button>
    </span>
  );
}

function LibraryCard({
  item, posterUrl, onOpen,
}: { item: MediaItem; posterUrl?: string; onOpen: () => void }) {
  const progress = progressOf(item);
  const next = item.type === 'tv' ? nextEpisode(item) : null;
  const badge = STATUS_BADGE[item.status];
  const glow = item.emotion ? emotionById(item.emotion).color : undefined;

  return (
    <button onClick={onOpen} className="group text-left transition-transform active:scale-[0.97]">
      <div
        className="relative aspect-2/3 overflow-hidden rounded-2xl border border-line bg-panel"
        style={glow ? { boxShadow: `0 6px 24px -8px ${glow}66` } : undefined}
      >
        <Poster item={item} posterUrl={posterUrl} className="h-full w-full" />
        {item.emotion && (
          <span className="absolute top-2 right-2 flex h-7 w-7 items-center justify-center rounded-full bg-ink/70 text-sm backdrop-blur-sm">
            {emotionById(item.emotion).emoji}
          </span>
        )}
        {item.rating > 0 && (
          <span className="absolute top-2 left-2 rounded-full bg-ink/70 px-2 py-0.5 font-mono text-[11px] font-semibold text-ember backdrop-blur-sm">
            ★ {item.rating}
          </span>
        )}
        {badge ? (
          <span
            aria-label={badge.label}
            className={`absolute bottom-2 left-2 flex h-6 w-6 items-center justify-center rounded-full shadow-md ${badge.className}`}
          >
            <badge.icon size={14} strokeWidth={3} />
          </span>
        ) : (
          progress > 0 && progress < 1 && (
            <ProgressBar value={progress} className="absolute right-2 bottom-2 left-2 h-1.5 bg-ink/60" />
          )
        )}
      </div>
      <p className="mt-2 truncate text-sm font-semibold">{item.title}</p>
      <p className="truncate font-mono text-[11px] text-dim">
        {item.type === 'movie'
          ? item.watchedAt ? 'Watched' : (item.year ?? 'Movie')
          : next
            ? `Next · S${next.season}E${next.ep.n}`
            : totalCount(item) > 0
              ? 'Caught up'
              : (item.year ?? '')}
        {item.type === 'tv' && ` · ${watchedCount(item)}/${totalCount(item)}`}
      </p>
    </button>
  );
}

export function LibraryScreen({
  onOpenItem, onGoSearch,
}: { onOpenItem: (id: string) => void; onGoSearch: () => void }) {
  const { items, posterUrls } = useStore();
  const [kind, setKind] = useSavedFilter(KIND_KEY, DEFAULT_KIND, KINDS);
  const [status, setStatus] = useSavedFilter(STATUS_KEY, DEFAULT_STATUS, STATUSES);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtered = kind !== DEFAULT_KIND || status !== DEFAULT_STATUS;
  const allItems = useMemo(() => Object.values(items), [items]);

  const list = useMemo(() => {
    return allItems
      .filter((it) => matchesKind(it, kind) && matchesStatus(it, status))
      .sort((a, b) => b.addedAt - a.addedAt);
  }, [allItems, kind, status]);

  const empty = Object.keys(items).length === 0;

  return (
    <div className="px-4 pt-safe">
      <header className="flex items-end justify-between pt-6 pb-4">
        <div>
          <p className="font-mono text-[11px] tracking-[0.25em] text-dim uppercase">Your library</p>
          <h1 className="glow-text text-3xl font-bold tracking-tight">Afterglow</h1>
        </div>
        {!empty && (
          <button
            onClick={() => setFiltersOpen(true)}
            className="relative flex h-10 w-10 items-center justify-center rounded-full bg-panel text-dim transition-transform active:scale-90"
            aria-label="Filters"
            aria-haspopup="dialog"
          >
            <SlidersHorizontal size={20} strokeWidth={2.25} />
            {filtered && <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-ember" />}
          </button>
        )}
      </header>

      {!empty && (status !== 'all' || kind !== 'all') && (
        <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
          {status !== 'all' && (
            <ActiveChip label={STATUSES.find((s) => s.id === status)!.label} onClear={() => setStatus('all')} />
          )}
          {kind !== 'all' && (
            <ActiveChip label={KINDS.find((k) => k.id === kind)!.label} onClear={() => setKind('all')} />
          )}
        </div>
      )}

      {filtersOpen && (
        <FilterSheet
          items={allItems}
          kind={kind}
          status={status}
          onKind={setKind}
          onStatus={setStatus}
          onClose={() => setFiltersOpen(false)}
        />
      )}

      {empty ? (
        <div className="mt-20 flex flex-col items-center text-center">
          <Clapperboard size={40} className="text-dim" />
          <p className="mt-4 text-lg font-semibold">Nothing here yet</p>
          <p className="mt-1 max-w-60 text-sm text-dim">
            Add your first show or movie and start tracking what you watch.
          </p>
          <button
            onClick={onGoSearch}
            className="glow-gradient mt-5 rounded-full px-5 py-2.5 font-semibold text-ink"
          >
            Find something to watch
          </button>
        </div>
      ) : list.length === 0 ? (
        <p className="mt-16 text-center text-sm text-dim">No titles match these filters.</p>
      ) : (
        <div className="mt-4 grid grid-cols-3 gap-x-3 gap-y-5 pb-28">
          {list.map((item) => (
            <LibraryCard
              key={item.id}
              item={item}
              posterUrl={posterUrls[item.id]}
              onOpen={() => onOpenItem(item.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
