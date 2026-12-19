// The phone's Back gesture closes what's open (a title, a preview) instead of leaving the app.
// Whatever is open shares one history entry, pushed when the first thing opens.
import { useEffect, useRef } from 'react';

const ENTRY = { afterglowOverlay: true };

let openCount = 0;
let hasEntry = false;
let skipNextPop = false;
const closers = new Set<() => void>();

function reconcile() {
  try {
    if (openCount > 0 && !hasEntry) {
      window.history.pushState(ENTRY, '');
      hasEntry = true;
    } else if (openCount === 0 && hasEntry) {
      // closed from the screen, not by Back: take the entry off again
      hasEntry = false;
      skipNextPop = true;
      window.history.back();
    }
  } catch {
    // sandboxed previews refuse history changes; Back just isn't handled there
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    if (skipNextPop) {
      skipNextPop = false;
      return;
    }
    hasEntry = false;
    for (const close of [...closers]) close();
  });
  // a reload keeps the entry but not what was open, which would make the next Back do nothing
  if (window.history.state?.afterglowOverlay) window.history.back();
}

export function useBackCloses(open: boolean, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const closer = () => closeRef.current();
    closers.add(closer);
    openCount++;
    // after the commit, so one thing closing as another opens keeps the entry
    queueMicrotask(reconcile);
    return () => {
      closers.delete(closer);
      openCount--;
      queueMicrotask(reconcile);
    };
  }, [open]);
}
