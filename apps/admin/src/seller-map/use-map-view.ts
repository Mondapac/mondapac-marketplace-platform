'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { panBy, zoomAt, type Pixel, type Size, type View } from './geo.ts';

const FIRST_SIZE: Size = { width: 800, height: 560 };
/** A press that moves less than this is a click. */
const DRAG_PIXELS = 5;
const MOVE_MS = 280;

/** The size of the picture, followed as the page changes. */
export function useSize(ref: RefObject<HTMLElement | null>): Size {
  const [size, setSize] = useState(FIRST_SIZE);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return undefined;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element;
      if (width > 0 && height > 0) {
        setSize((known) =>
          known.width === width && known.height === height ? known : { width, height },
        );
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

const calm = (): boolean =>
  typeof window.matchMedia !== 'function' ||
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export interface MapMotion {
  readonly view: View;
  /** Shows another view at once. */
  readonly show: (view: View) => void;
  /** Moves there, or shows it at once for a person who asked for less motion. */
  readonly moveTo: (view: View) => void;
}

/** The one view of the picture, which the plain map, the Mapbox map and the circles all follow. */
export function useMotion(first: View): MapMotion {
  const [view, setView] = useState(first);
  const now = useRef(first);
  const frame = useRef(0);
  const show = useCallback((next: View) => {
    cancelAnimationFrame(frame.current);
    now.current = next;
    setView(next);
  }, []);
  const moveTo = useCallback(
    (next: View) => {
      if (calm()) {
        show(next);
        return;
      }
      cancelAnimationFrame(frame.current);
      const from = now.current;
      let start: number | null = null;
      const step = (time: number) => {
        start ??= time;
        const part = Math.min(1, (time - start) / MOVE_MS);
        const eased = 1 - (1 - part) ** 3;
        const between = (a: number, b: number) => a + (b - a) * eased;
        const at: View =
          part === 1
            ? next
            : {
                zoom: between(from.zoom, next.zoom),
                centre: [
                  between(from.centre[0], next.centre[0]),
                  between(from.centre[1], next.centre[1]),
                ],
              };
        now.current = at;
        setView(at);
        if (part < 1) frame.current = requestAnimationFrame(step);
      };
      frame.current = requestAnimationFrame(step);
    },
    [show],
  );
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  return { view, show, moveTo };
}

/**
 * Drag, wheel, pinch and double click on the picture. They move it and never change the level. The
 * page still scrolls over it: one finger is the page's (two move the map), and so is the wheel until
 * the map has the focus or Ctrl is held. `onHint` says that a finger tried alone.
 */
export function useGestures(
  ref: RefObject<HTMLElement | null>,
  size: Size,
  { view, show, moveTo }: MapMotion,
  onHint: () => void,
): void {
  const latest = useRef({ view, size, onHint });
  useEffect(() => {
    latest.current = { view, size, onHint };
  });
  useEffect(() => {
    const element = ref.current;
    if (element === null) return undefined;
    const pointers = new Map<number, Pixel>();
    let dragging = false;
    let pressed: Pixel = [0, 0];
    const at = (event: MouseEvent): Pixel => {
      const box = element.getBoundingClientRect();
      return [event.clientX - box.x, event.clientY - box.y];
    };
    const apply = (next: View) => {
      latest.current = { ...latest.current, view: next };
      show(next);
    };
    const down = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (pointers.size === 0) {
        dragging = false;
        pressed = at(event);
      }
      pointers.set(event.pointerId, at(event));
    };
    const move = (event: PointerEvent) => {
      const before = pointers.get(event.pointerId);
      if (before === undefined) return;
      const here = at(event);
      // One finger scrolls the page (`touch-action: pan-y`).
      if (event.pointerType === 'touch' && pointers.size === 1) {
        const moved = Math.hypot(here[0] - pressed[0], here[1] - pressed[1]);
        if (moved > 4 * DRAG_PIXELS) latest.current.onHint();
        return;
      }
      if (!dragging) {
        const moved = Math.hypot(here[0] - pressed[0], here[1] - pressed[1]);
        if (moved < DRAG_PIXELS && pointers.size === 1) return;
        dragging = true;
        for (const id of pointers.keys()) element.setPointerCapture?.(id);
      }
      const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
      pointers.set(event.pointerId, here);
      const { view: from, size: area } = latest.current;
      if (other === undefined) {
        apply(panBy(from, here[0] - before[0], here[1] - before[1], area));
        return;
      }
      const spread = (point: Pixel) => Math.hypot(point[0] - other[0], point[1] - other[1]);
      const middle = (point: Pixel): Pixel => [
        (point[0] + other[0]) / 2,
        (point[1] + other[1]) / 2,
      ];
      const [was, is] = [middle(before), middle(here)];
      const panned = panBy(from, is[0] - was[0], is[1] - was[1], area);
      const grown = Math.log2(Math.max(1, spread(here)) / Math.max(1, spread(before)));
      apply(zoomAt(panned, panned.zoom + grown, is, area));
    };
    const up = (event: PointerEvent) => pointers.delete(event.pointerId);
    // The click that ends a drag opens nothing.
    const click = (event: MouseEvent) => {
      if (!dragging) return;
      dragging = false;
      event.stopPropagation();
      event.preventDefault();
    };
    // Two fingers are the map's, or the browser would scroll the page with them.
    const touch = (event: TouchEvent) => {
      if (event.touches.length > 1 && event.cancelable) event.preventDefault();
    };
    const wheel = (event: WheelEvent) => {
      const zooms = event.ctrlKey || event.metaKey || element.contains(document.activeElement);
      if (!zooms) return;
      event.preventDefault();
      const { view: from, size: area } = latest.current;
      const lines = event.deltaMode === 0 ? 1 : 30;
      const step = -event.deltaY * lines * (event.ctrlKey ? 0.01 : 0.0025);
      apply(zoomAt(from, from.zoom + Math.max(-1, Math.min(1, step)), at(event), area));
    };
    const twice = (event: MouseEvent) => {
      if ((event.target as Element).closest('button, a') !== null) return;
      const { view: from, size: area } = latest.current;
      moveTo(zoomAt(from, from.zoom + 1, at(event), area));
    };
    element.addEventListener('pointerdown', down);
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', up);
    element.addEventListener('pointercancel', up);
    element.addEventListener('click', click, true);
    element.addEventListener('wheel', wheel, { passive: false });
    element.addEventListener('touchmove', touch, { passive: false });
    element.addEventListener('dblclick', twice);
    return () => {
      element.removeEventListener('pointerdown', down);
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', up);
      element.removeEventListener('pointercancel', up);
      element.removeEventListener('click', click, true);
      element.removeEventListener('wheel', wheel);
      element.removeEventListener('touchmove', touch);
      element.removeEventListener('dblclick', twice);
    };
  }, [ref, show, moveTo]);
}
