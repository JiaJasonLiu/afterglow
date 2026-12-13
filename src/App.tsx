import { useLayoutEffect, useRef, useState } from 'react';
import { CalendarClock, Compass, LibraryBig, Settings, X } from 'lucide-react';
import { useStore } from './hooks/useStore.ts';
import { setSyncNotice } from './engine/store.ts';
import { LibraryScreen } from './components/LibraryScreen.tsx';
import { ExploreScreen } from './components/ExploreScreen.tsx';
import { DetailScreen } from './components/DetailScreen.tsx';
import { ScheduleScreen } from './components/ScheduleScreen.tsx';
import { SettingsScreen } from './components/SettingsScreen.tsx';

type Tab = 'library' | 'explore' | 'schedule' | 'settings';

const TABS: { id: Tab; label: string; icon: typeof LibraryBig }[] = [
  { id: 'library', label: 'Library', icon: LibraryBig },
  { id: 'explore', label: 'Explore', icon: Compass },
  { id: 'schedule', label: 'Schedule', icon: CalendarClock },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const { ready, syncNotice } = useStore();
  const [tab, setTab] = useState<Tab>('library');
  const [openId, setOpenId] = useState<string | null>(null);
  // bumped by tapping Explore while already on it, which focuses its search
  const [exploreFocus, setExploreFocus] = useState(0);
  const listScrollY = useRef(0);

  // the page scrolls as a whole, so a show would otherwise open at the list's scroll position
  useLayoutEffect(() => {
    window.scrollTo(0, openId ? 0 : listScrollY.current);
  }, [openId]);

  if (!ready) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <p className="glow-text animate-pulse text-2xl font-bold">Afterglow</p>
      </div>
    );
  }

  const openItem = (id: string) => {
    listScrollY.current = window.scrollY;
    setOpenId(id);
  };

  return (
    <div className="mx-auto min-h-dvh max-w-md pt-[env(safe-area-inset-top)]">
      {/* iOS draws the page under the status bar (black-translucent); this keeps scrolled content from showing through it */}
      <div aria-hidden className="fixed inset-x-0 top-0 z-50 h-[env(safe-area-inset-top)] bg-ink" />
      {syncNotice && (
        <div className="sticky top-[env(safe-area-inset-top)] z-50 flex items-start gap-2 border-b border-line bg-panel-2 px-4 py-2.5 text-sm">
          <p className="flex-1">{syncNotice}</p>
          <button onClick={() => setSyncNotice('')} aria-label="Dismiss" className="text-dim">
            <X size={16} />
          </button>
        </div>
      )}
      {openId ? (
        <DetailScreen id={openId} onBack={() => setOpenId(null)} />
      ) : (
        <>
          {tab === 'library' && <LibraryScreen onOpenItem={openItem} onGoSearch={() => setTab('explore')} />}
          {tab === 'explore' && <ExploreScreen onOpenItem={openItem} focusSignal={exploreFocus} />}
          {tab === 'schedule' && <ScheduleScreen onOpenItem={openItem} />}
          {tab === 'settings' && <SettingsScreen />}
        </>
      )}

      {!openId && (
        <nav className="fixed inset-x-0 bottom-0 z-40">
          <div className="mx-auto flex max-w-md justify-around border-t border-line bg-panel/90 px-2 pt-2 pb-[max(calc(env(safe-area-inset-bottom)_-_14px),0.6rem)] backdrop-blur-md">
            {TABS.map(({ id, label, icon: Icon }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  onClick={() => {
                    if (id === 'explore' && tab === 'explore') setExploreFocus((n) => n + 1);
                    setTab(id);
                  }}
                  className="flex w-20 flex-col items-center gap-1 transition-transform active:scale-90"
                >
                  <Icon size={26} className={active ? 'text-ember' : 'text-dim'} strokeWidth={active ? 2.4 : 2} />
                  <span className={`text-xs font-semibold ${active ? 'glow-text' : 'text-dim'}`}>{label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
