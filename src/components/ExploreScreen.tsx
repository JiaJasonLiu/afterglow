import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, EyeOff, Loader2, Plus, SearchIcon, Star } from 'lucide-react';
import { useStore } from '../hooks/useStore.ts';
import { searchMulti, IMG, type SearchResult } from '../engine/tmdb.ts';
import { addFromSearch, dismiss, undismiss } from '../engine/store.ts';
import { buildTaste, loadExplore, unseen, type ExploreKind, type ExploreSection } from '../engine/explore.ts';
import { localToday } from '../engine/schedule.ts';
import type { MediaItem } from '../engine/types.ts';
import { PreviewScreen } from './PreviewScreen.tsx';
import { Poster, Skeleton } from './ui.tsx';

const resultId = (r: SearchResult) => `${r.type}-${r.tmdbId}`;

/** Shown as added straight away; if TMDB fails the title comes back and the toast says why */
function addOptimistically(result: SearchResult, onToast: (t: Toast) => void) {
  addFromSearch(result).catch((e: unknown) =>
    onToast({ text: `Couldn't add ${result.title}: ${e instanceof Error ? e.message : 'try again.'}` }),
  );
}

function ResultRow({
  result, inLibrary, adding, onOpen, onPreview, onToast,
}: {
  result: SearchResult;
  inLibrary: boolean;
  adding: boolean;
  onOpen: (id: string) => void;
  onPreview: () => void;
  onToast: (t: Toast) => void;
}) {
  const id = resultId(result);
  const added = inLibrary || adding;
  const kindLabel = result.isAnime ? 'Anime' : result.type === 'tv' ? 'TV' : 'Movie';

  return (
    <div className="flex items-center gap-3 rounded-2xl border border-line bg-panel p-2.5">
      {/* until the add finishes there's no library item to open, so it previews */}
      <button onClick={() => (inLibrary ? onOpen(id) : onPreview())} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        {result.posterPath ? (
          <img src={IMG(result.posterPath, 'w92')} alt="" className="h-16 w-11 shrink-0 rounded-lg object-cover" />
        ) : (
          <div className="h-16 w-11 shrink-0 rounded-lg bg-panel-2" />
        )}
        <div className="min-w-0">
          <p className="truncate font-semibold">{result.title}</p>
          <p className="font-mono text-[11px] text-dim">
            {kindLabel}
            {result.year ? ` · ${result.year}` : ''}
          </p>
          <p className="mt-0.5 line-clamp-1 text-xs text-dim">{result.overview}</p>
        </div>
      </button>
      <button
        onClick={() => !added && addOptimistically(result, onToast)}
        disabled={added}
        aria-label={added ? 'In library' : `Add ${result.title}`}
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-transform active:scale-90 ${
          added ? 'bg-panel-2 text-ember' : 'glow-gradient text-ink'
        }`}
      >
        {added ? <Check size={18} /> : <Plus size={18} />}
      </button>
    </div>
  );
}

function ExploreCard({
  result, leaving, onPreview, onAdd, onDismiss,
}: { result: SearchResult; leaving: boolean; onPreview: () => void; onAdd: () => void; onDismiss: () => void }) {
  return (
    // the -mr-3 swallows the row's gap-3, so nothing is left behind once the width reaches 0
    <div
      aria-hidden={leaving || undefined}
      className={`shrink-0 snap-start overflow-hidden transition-[width,margin,opacity] duration-200 ease-out motion-reduce:transition-none ${
        leaving ? 'pointer-events-none -mr-3 w-0 opacity-0' : 'w-28'
      }`}
    >
      <div className="w-28">
        <div className="relative">
          <button onClick={onPreview} className="block w-full" aria-label={`Preview ${result.title}`}>
            <Poster item={result} className="aspect-[2/3] w-full rounded-xl" />
          </button>
          <button
            onClick={onDismiss}
            aria-label={`Not interested in ${result.title}`}
            className="absolute top-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-ink/70 text-dim backdrop-blur-sm active:scale-90"
          >
            <EyeOff size={14} />
          </button>
          <button
            onClick={onAdd}
            aria-label={`Add ${result.title}`}
            className="glow-gradient absolute right-1.5 bottom-1.5 flex h-8 w-8 items-center justify-center rounded-full text-ink shadow-lg active:scale-90"
          >
            <Plus size={16} />
          </button>
        </div>
        <p className="mt-1.5 line-clamp-2 text-xs leading-tight font-semibold">{result.title}</p>
        <p className="mt-0.5 flex items-center gap-1 font-mono text-[10px] text-dim">
          {result.year}
          {result.voteAverage ? (
            <>
              {result.year && ' · '}
              <Star size={9} className="text-ember" fill="currentColor" strokeWidth={0} />
              {result.voteAverage.toFixed(1)}
            </>
          ) : null}
        </p>
      </div>
    </div>
  );
}

const ROW_LIMIT = 20;
const COLLAPSE_MS = 200;

function SectionRow({
  section, items, adding, dismissed, onPreview, onToast,
}: {
  section: ExploreSection;
  items: Record<string, MediaItem>;
  adding: string[];
  dismissed: ReturnType<typeof useStore>['dismissed'];
  onPreview: (r: SearchResult) => void;
  onToast: (t: Toast) => void;
}) {
  // added or hidden cards stay in place while they collapse, then drop out
  const [leaving, setLeaving] = useState<string[]>([]);
  const leave = (id: string) => {
    setLeaving((l) => [...l, id]);
    setTimeout(() => setLeaving((l) => l.filter((x) => x !== id)), COLLAPSE_MS);
  };
  const shown = new Set(
    unseen(section.results, (id) => Boolean(items[id]) || adding.includes(id), dismissed).slice(0, ROW_LIMIT).map(resultId),
  );
  const listed = new Set<string>();
  const results = section.results.filter((r) => {
    const id = resultId(r);
    if (listed.has(id) || !(shown.has(id) || leaving.includes(id))) return false;
    listed.add(id);
    return true;
  });
  if (!section.error && results.length === 0) return null;
  return (
    <section className="mt-6">
      <h2 className="mb-2 text-lg font-bold tracking-tight">{section.title}</h2>
      {section.error ? (
        <p className="text-sm text-rose">{section.error}</p>
      ) : (
        <div className="-mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
          {results.map((r) => (
            <ExploreCard
              key={resultId(r)}
              result={r}
              leaving={leaving.includes(resultId(r)) && !shown.has(resultId(r))}
              onPreview={() => onPreview(r)}
              onAdd={() => {
                leave(resultId(r));
                addOptimistically(r, onToast);
                onToast({ text: `Added ${r.title} to your watchlist` });
              }}
              onDismiss={() => {
                leave(resultId(r));
                dismiss(resultId(r), r.title);
                onToast({ text: `Hid ${r.title}`, undo: () => undismiss(resultId(r)) });
              }}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function SkeletonRows() {
  return (
    <>
      {[0, 1].map((i) => (
        <div key={i} className="mt-6">
          <Skeleton className="mb-2 h-5 w-32 rounded-md" />
          <div className="flex gap-3 overflow-hidden">
            {[0, 1, 2, 3].map((j) => <Skeleton key={j} className="aspect-[2/3] w-28 shrink-0 rounded-xl" />)}
          </div>
        </div>
      ))}
    </>
  );
}

interface Toast {
  text: string;
  undo?: () => void;
}

// Outlive the component so search, filter and rows survive switching tabs or opening a title
const lastSearch: { query: string; preview: SearchResult | null } = { query: '', preview: null };
// Every query's results this session, so backspacing to one shows it at once
const searchCache = new Map<string, SearchResult[]>();
const searchKey = (query: string) => query.trim().toLowerCase();
const SEARCH_DELAY_MS = 200;
let lastKind: ExploreKind = 'shows';
let focusHandled = 0;
const exploreCache = new Map<string, Promise<ExploreSection[]>>();
const lastShown: Partial<Record<ExploreKind, ExploreSection[]>> = {};

/** The rows for a kind, refetched only when the parts of your taste they're built from change; nothing loads while `paused` */
function useExploreSections(kind: ExploreKind, items: Record<string, MediaItem>, paused: boolean) {
  const taste = useMemo(() => buildTaste(Object.values(items), kind), [items, kind]);
  const today = localToday();
  const key = JSON.stringify([kind, today, taste.seeds.map((s) => s.tmdbId), taste.genres.slice(0, 3).map((g) => g.id), taste.anime >= 1]);
  const [sections, setSections] = useState<ExploreSection[] | undefined>(lastShown[kind]);

  useEffect(() => {
    if (paused) return;
    let live = true;
    setSections(lastShown[kind]);
    let p = exploreCache.get(key);
    if (!p) {
      p = loadExplore(taste, kind, today);
      exploreCache.set(key, p);
    }
    void p.then((s) => {
      // a row that failed (offline, say) is tried again next time Explore opens
      if (s.some((x) => x.error)) exploreCache.delete(key);
      lastShown[kind] = s;
      if (live) setSections(s);
    });
    return () => {
      live = false;
    };
    // `key` captures everything in `taste` the rows depend on
  }, [key, paused]);

  return sections;
}

export function ExploreScreen({ onOpenItem, focusSignal }: { onOpenItem: (id: string) => void; focusSignal: number }) {
  const { items, adding, dismissed } = useStore();
  const [query, setQuery] = useState(lastSearch.query);
  const [results, setResults] = useState<SearchResult[]>(searchCache.get(searchKey(lastSearch.query)) ?? []);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const [kind, setKindState] = useState<ExploreKind>(lastKind);
  const [toast, setToast] = useState<Toast | null>(null);
  const [preview, setPreviewState] = useState<SearchResult | null>(lastSearch.preview);
  const inputRef = useRef<HTMLInputElement>(null);
  const setPreview = (r: SearchResult | null) => {
    lastSearch.preview = r;
    setPreviewState(r);
  };
  const setKind = (k: ExploreKind) => {
    lastKind = k;
    setKindState(k);
  };
  const seq = useRef(0);
  // the rows wait while you search, so they don't compete with it for the network
  const sections = useExploreSections(kind, items, query.trim() !== '');

  // A phone's keyboard would cover the rows, so there it waits for a second tap on the tab
  useEffect(() => {
    const retapped = focusSignal !== focusHandled;
    focusHandled = focusSignal;
    if (retapped || window.matchMedia?.('(pointer: fine)').matches) inputRef.current?.focus();
  }, [focusSignal]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    lastSearch.query = query;
    const q = query.trim();
    const key = searchKey(q);
    const mySeq = ++seq.current;
    const cached = searchCache.get(key);
    if (!q || cached) {
      setResults(cached ?? []);
      setError('');
      setSearching(false);
      return;
    }
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const res = await searchMulti(q);
        searchCache.set(key, res);
        if (seq.current !== mySeq) return;
        setResults(res);
        setError('');
      } catch (e) {
        if (seq.current !== mySeq) return;
        setError(e instanceof Error ? e.message : 'Search failed.');
      } finally {
        if (seq.current === mySeq) setSearching(false);
      }
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(t);
  }, [query]);

  if (preview) {
    // Leaving the preview first makes Back from the detail land on Explore, not here
    const openFromPreview = (id: string) => {
      setPreview(null);
      onOpenItem(id);
    };
    return <PreviewScreen result={preview} onBack={() => setPreview(null)} onOpenItem={openFromPreview} />;
  }

  return (
    <div className="px-4">
      <header className="pt-6 pb-3">
        <p className="font-mono text-[11px] tracking-[0.25em] text-dim uppercase">Find your next watch</p>
        <h1 className="text-3xl font-bold tracking-tight">Explore</h1>
      </header>
      <div className="flex items-center gap-2 rounded-2xl border border-line bg-panel px-3.5 py-3">
        <SearchIcon size={18} className="shrink-0 text-dim" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Shows, anime, movies…"
          className="w-full bg-transparent outline-none placeholder:text-dim"
          enterKeyHint="search"
        />
        {searching && <Loader2 size={18} className="shrink-0 animate-spin text-dim" />}
      </div>

      {query.trim() ? (
        <>
          {error && <p className="mt-3 text-sm text-rose">{error}</p>}
          <div className="mt-4 flex flex-col gap-2.5 pb-28">
            {results.map((r) => (
              <ResultRow
                key={resultId(r)}
                result={r}
                inLibrary={Boolean(items[resultId(r)])}
                adding={adding.includes(resultId(r))}
                onOpen={onOpenItem}
                onPreview={() => setPreview(r)}
                onToast={setToast}
              />
            ))}
            {!searching && results.length === 0 && !error && (
              <p className="mt-10 text-center text-sm text-dim">No matches. Try a different spelling.</p>
            )}
          </div>
        </>
      ) : (
        <div className="pb-28">
          <div role="tablist" className="mt-4 flex rounded-full border border-line bg-panel p-1">
            {(
              [
                ['shows', 'Shows & anime'],
                ['movies', 'Movies'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                role="tab"
                aria-selected={kind === k}
                onClick={() => setKind(k)}
                className={`flex-1 rounded-full py-1.5 text-sm font-semibold transition-colors ${
                  kind === k ? 'glow-gradient text-ink' : 'text-dim'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {sections ? (
            sections.map((s) => (
              <SectionRow key={s.id} section={s} items={items} adding={adding} dismissed={dismissed} onPreview={setPreview} onToast={setToast} />
            ))
          ) : (
            <SkeletonRows />
          )}
        </div>
      )}

      {toast && (
        <div className="fixed inset-x-0 bottom-24 z-40 mx-auto max-w-md px-4">
          <div role="status" className="animate-pop-in flex items-center gap-3 rounded-2xl border border-line bg-panel-2 px-4 py-3 text-sm shadow-2xl">
            <p className="flex-1 truncate">{toast.text}</p>
            {toast.undo && (
              <button
                onClick={() => {
                  toast.undo?.();
                  setToast(null);
                }}
                className="font-semibold text-ember"
              >
                Undo
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
