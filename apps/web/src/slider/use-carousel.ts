import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';

// How a slider of the buyer site moves (WAI-ARIA Authoring Practices carousel), shared by the
// slider of the slide library (./slider.tsx) and the slider module (./hero-slider.tsx): the track is
// a scroll-snap row, so swiping is the browser's own; the script reads which slide is in view,
// scrolls to one, and runs autoplay. Autoplay is held while the pointer or keyboard focus is inside
// or the tab is hidden, never runs with reduced motion, and ends on a touch or the pause button.

const isRtl = (el: Element | null): boolean =>
  el !== null &&
  (getComputedStyle(el).direction === 'rtl' || el.closest('[dir]')?.getAttribute('dir') === 'rtl');

/** Only keyboard focus holds the rotation; a click that happens to focus a button does not. */
function keyboardFocus(target: Element): boolean {
  try {
    return target.matches(':focus-visible');
  } catch {
    return true;
  }
}

/** Follows a media query; false on the server and in a browser without `matchMedia`. */
function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const media = typeof window.matchMedia === 'function' ? window.matchMedia(query) : null;
    const read = () => setMatches(media?.matches === true);
    read();
    media?.addEventListener('change', read);
    return () => media?.removeEventListener('change', read);
  }, [query]);
  return matches;
}

/** The width from which `autoplay: 'desktop'` moves by itself. */
const DESKTOP = '(min-width: 900px)';

export interface CarouselOptions {
  readonly count: number;
  readonly autoplay: 'off' | 'desktop' | 'everywhere';
  /** How long a slide stays while autoplaying (milliseconds). */
  readonly interval: number;
  /** The buyer's first turn of the slides ends autoplay for good; Play starts it again. */
  readonly endOnUse?: boolean;
}

export interface CarouselState {
  readonly trackRef: RefObject<HTMLDivElement | null>;
  readonly dotsRef: RefObject<HTMLDivElement | null>;
  /** The script runs: the controls may be drawn and the slides out of view may be inert. */
  readonly ready: boolean;
  readonly current: number;
  /** This slider moves by itself here, so it needs a pause button. */
  readonly autoplay: boolean;
  readonly paused: boolean;
  /** It is moving now. */
  readonly running: boolean;
  readonly togglePaused: () => void;
  /** Shows a slide the buyer asked for. */
  readonly turnTo: (index: number) => void;
  readonly onDotKey: (event: KeyboardEvent<HTMLDivElement>) => void;
  readonly rootProps: {
    readonly onMouseEnter: () => void;
    readonly onMouseLeave: () => void;
    readonly onFocus: (event: FocusEvent<HTMLElement>) => void;
    readonly onBlur: (event: FocusEvent<HTMLElement>) => void;
    readonly onTouchStart: () => void;
  };
  readonly trackProps: { readonly onScroll: () => void; readonly onScrollEnd: () => void };
}

export function useCarousel({
  count,
  autoplay: mode,
  interval,
  endOnUse = false,
}: CarouselOptions): CarouselState {
  const trackRef = useRef<HTMLDivElement>(null);
  const dotsRef = useRef<HTMLDivElement>(null);
  const lock = useRef<number>(0);
  const frame = useRef<number>(0);
  const shown = useRef<number>(0);
  const [ready, setReady] = useState(false);
  const [current, setCurrent] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(false);
  const reduced = useMedia('(prefers-reduced-motion: reduce)');
  const desktop = useMedia(DESKTOP);

  useEffect(() => {
    setReady(true);
    const onVisibility = () => setHidden(document.hidden);
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      cancelAnimationFrame(frame.current);
    };
  }, []);

  const goTo = useCallback(
    (raw: number, smooth: boolean) => {
      const next = (raw + count) % count;
      shown.current = next;
      setCurrent(next);
      // While the programmatic scroll runs, the scroll handler must not read the slide it passes.
      lock.current = Date.now() + 800;
      const track = trackRef.current;
      const slide = track?.children[next] as HTMLElement | undefined;
      if (track === null || slide === undefined || typeof track.scrollBy !== 'function') return;
      const delta = slide.getBoundingClientRect().left - track.getBoundingClientRect().left;
      track.scrollBy({ left: delta, behavior: smooth && !reduced ? 'smooth' : 'auto' });
    },
    [count, reduced],
  );

  // A row of titles wider than its place scrolls: the current one is brought into view, by moving
  // that row alone. (`scrollIntoView` would move the page too, also while autoplay turns.)
  useEffect(() => {
    const row = dotsRef.current;
    const mark = row?.children[current];
    if (row === null || mark === undefined || typeof row.scrollBy !== 'function') return;
    const place = row.getBoundingClientRect();
    const box = mark.getBoundingClientRect();
    const left =
      box.left < place.left
        ? box.left - place.left
        : box.right > place.right
          ? box.right - place.right
          : 0;
    if (left !== 0) row.scrollBy({ left, behavior: reduced ? 'auto' : 'smooth' });
  }, [current, reduced]);

  const turnTo = (index: number) => {
    if (endOnUse) setPaused(true);
    goTo(index, true);
  };

  // The slide nearest the start edge of the track is the current one (the buyer scrolled or swiped).
  const readScroll = useCallback(() => {
    const track = trackRef.current;
    if (track === null || Date.now() < lock.current) return;
    const edge = track.getBoundingClientRect().left;
    let nearest = 0;
    let best = Infinity;
    Array.from(track.children).forEach((slide, i) => {
      const gap = Math.abs(slide.getBoundingClientRect().left - edge);
      if (gap < best) {
        best = gap;
        nearest = i;
      }
    });
    if (nearest !== shown.current && endOnUse) setPaused(true);
    shown.current = nearest;
    setCurrent(nearest);
  }, [endOnUse]);

  const autoplay =
    ready && count > 1 && !reduced && (mode === 'everywhere' || (mode === 'desktop' && desktop));
  const running = autoplay && !paused && !hovered && !focused && !hidden;
  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(() => goTo(current + 1, current + 1 < count), interval);
    return () => clearTimeout(timer);
  }, [running, current, count, interval, goTo]);

  return {
    trackRef,
    dotsRef,
    ready,
    current,
    autoplay,
    paused,
    running,
    togglePaused: () => setPaused((was) => !was),
    turnTo,
    onDotKey: (event) => {
      const back = isRtl(event.currentTarget) ? 'ArrowRight' : 'ArrowLeft';
      const forward = back === 'ArrowLeft' ? 'ArrowRight' : 'ArrowLeft';
      let target: number | null = null;
      if (event.key === forward) target = Math.min(current + 1, count - 1);
      else if (event.key === back) target = Math.max(current - 1, 0);
      else if (event.key === 'Home') target = 0;
      else if (event.key === 'End') target = count - 1;
      if (target === null) return;
      event.preventDefault();
      turnTo(target);
      (dotsRef.current?.children[target] as HTMLElement | undefined)?.focus();
    },
    rootProps: {
      onMouseEnter: () => setHovered(true),
      onMouseLeave: () => setHovered(false),
      onFocus: (event) => setFocused(keyboardFocus(event.target)),
      onBlur: (event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      },
      onTouchStart: () => setPaused(true),
    },
    trackProps: {
      onScroll: () => {
        if (frame.current !== 0) return;
        frame.current = requestAnimationFrame(() => {
          frame.current = 0;
          readScroll();
        });
      },
      onScrollEnd: () => {
        lock.current = 0;
        readScroll();
      },
    },
  };
}
