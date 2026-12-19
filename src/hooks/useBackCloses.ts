// The phone's Back gesture closes the topmost thing that's open (a sheet, then the title under it)
// instead of leaving the app. Each open thing owns one history entry.
import { useEffect, useRef } from 'react';

// what's open, bottom to top
const closers: (() => void)[] = [];
// history entries pushed for them
let entries = 0;
// popstate events caused by taking entries off again, not by the user going back
let ownPops = 0;

function reconcile() {
  try {
    while (entries < closers.length) window.history.pushState({ afterglowOverlay: ++entries }, '');
    if (entries > closers.length) {
      // closed from the screen, not by Back: take its entries off again
      const extra = entries - closers.length;
      entries = closers.length;
      ownPops++;
      window.history.go(-extra);
    }
  } catch {
    // sandboxed previews refuse history changes; Back just isn't handled there
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    if (ownPops > 0) {
      ownPops--;
      return;
    }
    if (entries === 0) return;
    entries--;
    closers[closers.length - 1]?.();
  });
  // a reload keeps the entries but not what was open, which would make the next Backs do nothing
  const stale = window.history.state?.afterglowOverlay;
  if (typeof stale === 'number' && stale > 0) window.history.go(-stale);
}

export function useBackCloses(open: boolean, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const closer = () => closeRef.current();
    closers.push(closer);
    // after the commit, so one sheet closing as another opens reuses the entry
    queueMicrotask(reconcile);
    return () => {
      closers.splice(closers.indexOf(closer), 1);
      queueMicrotask(reconcile);
    };
  }, [open]);
}
