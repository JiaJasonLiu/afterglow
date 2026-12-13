import { useEffect, type ReactNode, useMemo, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { useStore } from '../hooks/useStore.ts';
import { getState, refreshAiring } from '../engine/store.ts';
import { buildSchedule, localToday, type ScheduleEntry } from '../engine/schedule.ts';
import type { MediaItem } from '../engine/types.ts';
import { Poster } from './ui.tsx';

const BATCH = 5;

function whenLabel(e: ScheduleEntry): string {
  if (e.daysAway === 0) return 'Today';
  if (e.daysAway === 1) return 'Tomorrow';
  const [y, m, d] = e.airDate.split('-').map(Number);
  const date = new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: 'short', day: 'numeric', month: 'short', year: y === new Date().getFullYear() ? undefined : 'numeric',
  });
  return `${date} · in ${e.daysAway} days`;
}

function ShowRow({
  item, posterUrl, onOpen, children,
}: { item: MediaItem; posterUrl?: string; onOpen: () => void; children?: ReactNode }) {
  return (
    <button
      onClick={onOpen}
      className="flex w-full items-center gap-3 rounded-2xl border border-line bg-panel p-2.5 text-left transition-transform active:scale-[0.98]"
    >
      <Poster item={item} posterUrl={posterUrl} className="h-16 w-11 shrink-0 rounded-lg" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{item.title}</p>
        {children}
      </div>
    </button>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-5">
      <p className="mb-2 font-mono text-[11px] tracking-[0.2em] text-dim uppercase">{title}</p>
      <div className="flex flex-col gap-2">{children}</div>
    </section>
  );
}

export function ScheduleScreen({ onOpenItem }: { onOpenItem: (id: string) => void }) {
  const { items, posterUrls } = useStore();
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);
  const schedule = useMemo(() => buildSchedule(Object.values(items), localToday()), [items]);

  useEffect(() => {
    let cancelled = false;
    const ids = Object.values(getState().items)
      .filter((i) => i.type === 'tv' && i.status !== 'dropped')
      .map((i) => i.id);
    if (!ids.length) return;
    setChecking(true);
    void (async () => {
      for (let i = 0; i < ids.length && !cancelled; i += BATCH) {
        const results = await Promise.allSettled(ids.slice(i, i + BATCH).map(refreshAiring));
        if (results.some((r) => r.status === 'rejected')) setFailed(true);
      }
      if (!cancelled) setChecking(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const rows = (list: ScheduleEntry[]) =>
    list.map((e) => (
      <ShowRow key={e.item.id} item={e.item} posterUrl={posterUrls[e.item.id]} onOpen={() => onOpenItem(e.item.id)}>
        <p className="truncate text-sm text-dim">
          <span className="font-mono text-xs">S{e.season}·E{e.episode}</span> {e.name}
        </p>
        <p className="mt-0.5 text-xs font-semibold text-ember">{whenLabel(e)}</p>
      </ShowRow>
    ));
  const empty = Object.values(schedule).every((list) => list.length === 0);

  return (
    <div className="px-4 pb-28">
      <header className="pt-6 pb-1">
        <p className="font-mono text-[11px] tracking-[0.25em] text-dim uppercase">Coming up</p>
        <h1 className="text-3xl font-bold tracking-tight">Schedule</h1>
        <p className="mt-1 h-4 text-xs text-dim">
          {checking ? 'Checking for new air dates…' : failed ? "Couldn't check every show. Showing saved dates." : ''}
        </p>
      </header>

      {empty && !checking && (
        <div className="mt-10 flex flex-col items-center text-center text-dim">
          <CalendarClock size={40} />
          <p className="mt-3 font-semibold text-cream">Nothing on the way</p>
          <p className="mt-1 text-sm">Shows you follow that are still airing show up here with their next episode.</p>
        </div>
      )}

      {schedule.today.length > 0 && <Section title="Today">{rows(schedule.today)}</Section>}
      {schedule.tomorrow.length > 0 && <Section title="Tomorrow">{rows(schedule.tomorrow)}</Section>}
      {schedule.thisWeek.length > 0 && <Section title="This week">{rows(schedule.thisWeek)}</Section>}
      {schedule.nextWeek.length > 0 && <Section title="Next week">{rows(schedule.nextWeek)}</Section>}
      {schedule.later.length > 0 && <Section title="Later">{rows(schedule.later)}</Section>}
      {schedule.noDate.length > 0 && (
        <Section title="Returning · no date yet">
          {schedule.noDate.map((item) => (
            <ShowRow key={item.id} item={item} posterUrl={posterUrls[item.id]} onOpen={() => onOpenItem(item.id)} />
          ))}
        </Section>
      )}
    </div>
  );
}
