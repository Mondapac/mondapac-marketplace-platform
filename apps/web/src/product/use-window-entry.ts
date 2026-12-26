import { useEffect, useRef, type MouseEvent } from 'react';

const MARK = 'sfWindow';

const marked = (): boolean => {
  const state: unknown = window.history.state;
  return typeof state === 'object' && state !== null && MARK in state;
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
  /** For the window's clicks: a link to a part of this page closes the window and goes there. */
  readonly follow: (event: MouseEvent, close: () => void) => void;
} {
  const holds = useRef(false);
  const closeNow = useRef(close);
  useEffect(() => {
    closeNow.current = close;
  });
  useEffect(() => {
    if (!open) return;
    // Next.js adds its own state to the entry, so going back to the page never loads it again. A page
    // loaded again while the window was open is already on such an entry.
    if (!marked()) window.history.pushState({ [MARK]: true }, '', window.location.href);
    holds.current = true;
    const back = () => {
      if (!holds.current || marked()) return;
      holds.current = false;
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
      if (marked()) window.history.back();
    },
    follow: (event, closeWindow) => {
      const link = (event.target as Element).closest('a[href^="#"]');
      if (link === null || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      holds.current = false;
      closeWindow();
      window.location.replace(link.getAttribute('href') ?? '#');
    },
  };
}
