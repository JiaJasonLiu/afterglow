import { useEffect, useState } from 'react';
import { Check, ChevronLeft, Loader2, Plus } from 'lucide-react';
import { useStore } from '../hooks/useStore.ts';
import { fetchFullItem, IMG, type SearchResult } from '../engine/tmdb.ts';
import { addItem, hasItem } from '../engine/store.ts';
import type { MediaItem } from '../engine/types.ts';
import { Poster, Skeleton } from './ui.tsx';
import { ProgressCard, SeasonBlock } from './DetailScreen.tsx';

type FullItem = Awaited<ReturnType<typeof fetchFullItem>>;

// Kept for the session so reopening a preview doesn't refetch the show and every season.
const previewCache = new Map<string, Promise<FullItem>>();

function loadPreview(type: SearchResult['type'], tmdbId: number): Promise<FullItem> {
  const key = `${type}-${tmdbId}`;
  let p = previewCache.get(key);
  if (!p) {
    p = fetchFullItem(type, tmdbId);
    p.catch(() => previewCache.delete(key));
    previewCache.set(key, p);
  }
  return p;
}

export function PreviewScreen({
  result, onBack, onOpenItem,
}: { result: SearchResult; onBack: () => void; onOpenItem: (id: string) => void }) {
  const { items } = useStore();
  const id = `${result.type}-${result.tmdbId}`;
  const inLibrary = Boolean(items[id]);
  const [full, setFull] = useState<FullItem | null>(null);
  const [error, setError] = useState('');
  const [backdropLoaded, setBackdropLoaded] = useState(false);
  const loading = !full && !error;

  useEffect(() => {
    let live = true;
    loadPreview(result.type, result.tmdbId)
      .then((f) => live && setFull(f))
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : 'Could not load this title.'));
    return () => {
      live = false;
    };
  }, [result.type, result.tmdbId]);

  const kind = result.isAnime ? 'Anime' : result.type === 'tv' ? 'TV' : 'Movie';
  const seasons = full?.seasons?.filter((s) => s.n > 0 && s.episodes.length > 0) ?? [];
  const episodes = seasons.reduce((sum, s) => sum + s.episodes.length, 0);
  const overview = full?.overview || result.overview;
  // until it's added, show the fetched details as an unwatched item
  const libraryItem: MediaItem = items[id] ?? { ...full!, status: 'plan', rating: 0, note: '', addedAt: 0 };
  const addIfMissing = () => {
    if (full && !hasItem(result.type, result.tmdbId)) addItem(full);
  };

  return (
    <div className="pb-28">
      <div className="relative h-52 w-full overflow-hidden">
        {/* the search results already loaded this poster, so it shows at once while the backdrop loads */}
        {result.posterPath && !backdropLoaded ? (
          <img
            src={IMG(result.posterPath)}
            alt=""
            className={`absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-xl ${loading ? 'motion-safe:animate-pulse' : ''}`}
          />
        ) : (
          !full?.backdropPath && (
            <div className="h-full w-full" style={{ background: 'radial-gradient(circle at 30% 20%, #FFB45433, transparent 70%)' }} />
          )
        )}
        {full?.backdropPath && (
          <img
            src={IMG(full.backdropPath, 'w780')}
            alt=""
            onLoad={() => setBackdropLoaded(true)}
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${backdropLoaded ? 'opacity-60' : 'opacity-0'}`}
          />
        )}
        <div className="absolute inset-0 bg-linear-to-t from-ink via-ink/40 to-transparent" />
        <button
          onClick={onBack}
          aria-label="Back to results"
          className="absolute top-4 left-4 flex h-10 w-10 items-center justify-center rounded-full bg-ink/60 backdrop-blur-sm"
        >
          <ChevronLeft size={22} />
        </button>
      </div>

      <div className="relative -mt-16 flex items-end gap-4 px-4">
        <Poster item={result} className="h-36 w-24 shrink-0 rounded-xl border border-line shadow-xl" />
        <div className="min-w-0 pb-1">
          <h1 className="text-xl leading-tight font-bold">{result.title}</h1>
          <p className="mt-1 font-mono text-[11px] text-dim">
            {[kind, result.year, ...(full?.genres.slice(0, 2) ?? [])].filter(Boolean).join(' · ')}
          </p>
        </div>
      </div>

      <div className="mt-5 flex flex-col gap-5 px-4">
        <button
          onClick={() => (inLibrary ? onOpenItem(id) : full && addItem(full))}
          disabled={!inLibrary && !full}
          className={`flex w-full items-center justify-center gap-2 rounded-2xl py-3.5 font-bold transition-transform active:scale-[0.98] ${
            inLibrary ? 'border border-line bg-panel text-ember' : full ? 'glow-gradient text-ink' : 'border border-line bg-panel text-dim'
          }`}
        >
          {inLibrary ? <Check size={18} /> : full ? <Plus size={18} /> : error ? null : <Loader2 size={18} className="animate-spin" />}
          {inLibrary ? 'In library · Open' : full ? 'Add to library' : error ? 'Unavailable' : 'Loading…'}
        </button>

        {items[id]?.type === 'tv' && <ProgressCard item={items[id]} />}

        {error && <p className="text-sm text-rose">{error}</p>}

        {loading && (
          <div role="status" aria-label="Loading details" className="flex flex-col gap-5">
            <Skeleton className="mx-1 h-3 w-2/5 rounded-full" />
            {result.type === 'tv' && (
              <div className="flex flex-col gap-2.5">
                <Skeleton className="mx-1 h-3 w-20 rounded-full" />
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-[66px] rounded-2xl" />
                ))}
              </div>
            )}
          </div>
        )}

        {full && (
          <p className="px-1 font-mono text-[11px] text-dim">
            {full.type === 'tv'
              ? `${seasons.length} season${seasons.length === 1 ? '' : 's'} · ${episodes} episode${episodes === 1 ? '' : 's'}${
                  full.airing?.status ? ` · ${full.airing.status}` : ''
                }`
              : full.runtime
                ? `${full.runtime} min`
                : ''}
          </p>
        )}

        {full?.seasons?.some((s) => s.episodes.length > 0) && (
          <div className="flex flex-col gap-2.5">
            <p className="px-1 font-mono text-[11px] tracking-[0.2em] text-dim uppercase">Episodes</p>
            {full?.seasons?.filter((s) => s.episodes.length > 0).map((season) => (
              <SeasonBlock key={season.n} item={libraryItem} seasonN={season.n} beforeChange={addIfMissing} />
            ))}
          </div>
        )}

        {overview && (
          <div className="px-1">
            <p className="font-mono text-[11px] tracking-[0.2em] text-dim uppercase">Synopsis</p>
            <p className="mt-2 text-sm leading-relaxed text-dim">{overview}</p>
          </div>
        )}
      </div>
    </div>
  );
}
