import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

// The one base of every row of the buyer site that moves sideways (slider design v5, PR 2.1): the
// slider module's views (./use-carousel.ts for Hero and Peek, ./cards-slider.tsx for Cards), the
// showcase rows, the swiping sections of the page layout and the shelves of the account home. A
// row is a scroll container, so touch, wheel and Tab move it without JavaScript; the script only
// reads where it stands and moves it by a step. Right to left, `scrollLeft` is 0 at the start and
// negative towards the end, and "forward" goes left: every reading here compares distances.

/** The row is drawn right to left (its own direction or its page's). */
export const isRtl = (el: Element | null): boolean =>
  el !== null &&
  (getComputedStyle(el).direction === 'rtl' || el.closest('[dir]')?.getAttribute('dir') === 'rtl');

/** The buyer asked their device for less motion; false where the browser cannot say. */
export const reducedMotion = (): boolean =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** How far an element's start edge is from the start edge of its row, along the reading order. */
export function fromStart(row: Element, item: Element): number {
  const place = row.getBoundingClientRect();
  const box = item.getBoundingClientRect();
  return isRtl(row) ? place.right - box.right : box.left - place.left;
}

/** Scrolls a row by `distance` pixels along its reading order (negative: back). */
export function scrollAlong(row: HTMLElement, distance: number, smooth = true): void {
  if (typeof row.scrollBy !== 'function') return;
  row.scrollBy({
    left: isRtl(row) ? -distance : distance,
    behavior: smooth && !reducedMotion() ? 'smooth' : 'auto',
  });
}

/** Where a row stands: at its start, at its end; null while it holds no more than it shows. */
export interface RowEdges {
  readonly start: boolean;
  readonly end: boolean;
}

export function edgesOf(row: HTMLElement): RowEdges | null {
  const travelled = Math.abs(row.scrollLeft);
  const room = row.scrollWidth - row.clientWidth;
  if (room <= 4) return null;
  return { start: travelled <= 4, end: travelled >= room - 4 };
}

export interface ScrollRowState<T extends HTMLElement> {
  readonly ref: RefObject<T | null>;
  /** Unknown (null) on the server, before the first reading and while all of it shows. */
  readonly edges: RowEdges | null;
  /** The script runs: buttons that move the row can be drawn. */
  readonly ready: boolean;
  /**
   * Moves by one step: `page` is the width that shows (less a part, so the buyer keeps their
   * place), `item` the width of one item and the gap after it.
   */
  readonly move: (direction: 1 | -1) => void;
  readonly onScroll: () => void;
}

export function useScrollRow<T extends HTMLElement>({
  step = 'page',
  share = 0.9,
}: {
  readonly step?: 'page' | 'item';
  /** For `page`: the part of the visible width one step moves. */
  readonly share?: number;
} = {}): ScrollRowState<T> {
  const ref = useRef<T>(null);
  const [edges, setEdges] = useState<RowEdges | null>(null);
  const [ready, setReady] = useState(false);
  const measure = useCallback(() => {
    if (ref.current !== null) setEdges(edgesOf(ref.current));
  }, []);
  useEffect(() => {
    setReady(true);
    measure();
    const el = ref.current;
    if (el === null) return undefined;
    // The row changes size with the window, a column, a font that arrives or a picture.
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure]);
  const move = useCallback(
    (direction: 1 | -1) => {
      const el = ref.current;
      if (el === null) return;
      let distance = el.clientWidth * share;
      if (step === 'item') {
        const first = el.firstElementChild;
        const second = first?.nextElementSibling;
        if (first === null || first === undefined) return;
        distance =
          second === null || second === undefined
            ? first.getBoundingClientRect().width
            : Math.abs(fromStart(el, second) - fromStart(el, first));
      }
      scrollAlong(el, direction * distance);
    },
    [share, step],
  );
  return { ref, edges, ready, move, onScroll: measure };
}
