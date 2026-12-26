import { useEffect, useRef, type MouseEvent } from 'react';

const MARK = 'sfWindow';

const marked = (): boolean => {
  const state: unknown = window.history.state;
  return typeof state === 'object' && state !== null && MARK in state;
};

/** The state of an entry without the mark: what Next.js needs to draw the page again. */
const unmarked = (state: unknown): unknown => {
  if (typeof state !== 'object' || state === null) return state;
  return Object.fromEntries(Object.entries(state).filter(([key]) => key !== MARK));
};

/**
 * Gives a window over the page its own history entry, so the browser's Back (and a phone's back
 * gesture) closes the window and not the page. The entry has the page's address. `leave` removes it
 * when the window closes in another way; a link followed from inside the window takes its place, so
 * Back from the next page returns to the page and not to an entry that shows nothing.
 */
export function useWindowEntry(
  open: boolean,
  close: () => void,
): {
  /** The window closed: takes its entry away, unless Back or a link already did. */
  readonly leave: () => void;
  /**
   * For the window's clicks: a link to a part of this page closes the window and goes there, with
   * the focus on the part's summary. True when it did.
   */
  readonly follow: (event: MouseEvent, close: () => void) => boolean;
} {
  const holds = useRef(false);
  /** How the browser restores the scroll position, while this window has changed it. */
  const scroll = useRef<ScrollRestoration | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const settle = () => {
    const kept = scroll.current;
    if (kept === null) return;
    // The browser scrolls after `popstate`. Opening again before this keeps the setting as it is.
    timer.current = setTimeout(() => {
      window.history.scrollRestoration = kept;
      scroll.current = null;
    }, 100);
  };
  const closeNow = useRef(close);
  useEffect(() => {
    closeNow.current = close;
  });
  useEffect(() => {
    if (!open) return;
    clearTimeout(timer.current);
    // Going back to an address with a part of the page in it (#food) scrolls to that part.
    if (window.location.hash !== '' && scroll.current === null) {
      scroll.current = window.history.scrollRestoration;
      window.history.scrollRestoration = 'manual';
    }
    // Next.js adds its own state to the entry, so going back to the page never loads it again. A page
    // loaded again while the window was open is already on such an entry.
    if (!marked()) window.history.pushState({ [MARK]: true }, '', window.location.href);
    holds.current = true;
    const back = () => {
      if (!holds.current || marked()) return;
      holds.current = false;
      settle();
      closeNow.current();
    };
    window.addEventListener('popstate', back);
    return () => {
      window.removeEventListener('popstate', back);
    };
  }, [open]);
  return {
    leave: () => {
      if (!holds.current) return;
      holds.current = false;
      // Without a look at the mark: a refresh of the page while the window is open writes the
      // entry's state again without it, and the entry is still there.
      window.addEventListener('popstate', settle, { once: true });
      window.history.back();
    },
    follow: (event, closeWindow) => {
      const link = (event.target as Element).closest('a[href^="#"]');
      if (link === null || event.ctrlKey || event.metaKey || event.shiftKey) return false;
      event.preventDefault();
      holds.current = false;
      const hash = link.getAttribute('href') ?? '#';
      const state = unmarked(window.history.state);
      closeWindow();
      window.location.replace(hash);
      // The browser gives the new entry no state, and Next.js draws nothing on Back to such an entry.
      window.history.replaceState(state, '', window.location.href);
      settle();
      document.getElementById(hash.slice(1))?.querySelector('summary')?.focus();
      return true;
    },
  };
}
