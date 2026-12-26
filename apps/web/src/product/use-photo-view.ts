import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import {
  FITTED,
  held,
  largestScale,
  scaledAt,
  stepScale,
  visiblePart,
  type PhotoBox,
  type PhotoView,
} from './photo-view.ts';

/** A press that moves less than this is still a press (a finger is less steady than a mouse). */
const SLOP = { mouse: 4, touch: 10 };
/** Two taps this close in time and place are a double tap. */
const DOUBLE_TAP = { ms: 300, px: 24 };
/** A swipe from the edge of the screen is the phone's own Back. */
const EDGE = 24;
/** A swipe changes the photo past this part of the stage's width, or faster than this. */
const TURN = { part: 0.25, speed: 0.4 };
/** A pull down closes the lightbox past this distance, or faster than this. */
const PULL = { px: 96, speed: 0.5 };
/** What a click and a double tap zoom to. */
const CLOSE_LOOK = 2;
/** How small a pinch can make the photo before it springs back. */
const LEAST_PINCH = 0.7;

interface Finger {
  x: number;
  y: number;
}
interface Gesture {
  kind: 'press' | 'pan' | 'turn' | 'pull' | 'pinch' | 'none';
  /** Where it began, and the view it began with. */
  from: Finger;
  view: PhotoView;
  /** Between the two fingers of a pinch. */
  distance: number;
  /** The last moves, for the speed at the end. */
  moves: { readonly at: number; readonly x: number; readonly y: number }[];
}

/**
 * The zoom of the lightbox photo: buttons and keys in steps, a click or a double tap to 200%, a
 * pinch, Ctrl and the wheel, and moving the zoomed photo with the mouse or a finger. On a fitted
 * photo a finger turns to the next photo or pulls the lightbox closed. Moves are written to the
 * photo itself; React hears only of the scale.
 */
export function usePhotoView({
  stage,
  frame,
  mark,
  open,
  wholePanel,
  onTurn,
  onPull,
}: {
  readonly stage: RefObject<HTMLDivElement | null>;
  readonly frame: RefObject<HTMLDivElement | null>;
  /** The frame of the mini map. */
  readonly mark: RefObject<HTMLElement | null>;
  readonly open: boolean;
  /** Zoomed in, the photo is seen in the whole panel and not only in its stage. */
  readonly wholePanel: boolean;
  /** A swipe: 1 for a move to the left, -1 to the right. False when there is no photo there. */
  readonly onTurn: (direction: 1 | -1, commit: boolean) => boolean;
  readonly onPull: () => void;
}) {
  const view = useRef<PhotoView>(FITTED);
  const [scale, setScale] = useState(1);
  const [atMax, setAtMax] = useState(false);

  // A ref, so that a turned phone changes no callback below.
  const whole = useRef(wholePanel);
  useEffect(() => {
    whole.current = wholePanel;
  }, [wholePanel]);
  const box = useCallback((): PhotoBox => {
    const area = (whole.current ? stage.current?.parentElement : stage.current) ?? null;
    const middle = middleOf(stage.current);
    const rect = area?.getBoundingClientRect();
    return {
      width: frame.current?.offsetWidth ?? 0,
      height: frame.current?.offsetHeight ?? 0,
      area: {
        left: (rect?.left ?? 0) - middle.x,
        right: (rect?.right ?? 0) - middle.x,
        top: (rect?.top ?? 0) - middle.y,
        bottom: (rect?.bottom ?? 0) - middle.y,
      },
    };
  }, [frame, stage]);

  const max = useCallback(() => {
    const files = [...(frame.current?.querySelectorAll('img') ?? [])].map((i) => i.naturalWidth);
    return largestScale(Math.max(0, ...files), frame.current?.offsetWidth ?? 0);
  }, [frame]);

  /** Draws a view; `free`: under a finger, without the easing. */
  const draw = useCallback(
    (next: PhotoView, free = false) => {
      view.current = next;
      const node = frame.current;
      if (node !== null) {
        node.style.transform =
          next.scale === 1 && next.x === 0 && next.y === 0
            ? ''
            : `translate(${next.x}px, ${next.y}px) scale(${next.scale})`;
        node.classList.toggle('free', free);
      }
      if (mark.current !== null) {
        const part = visiblePart(next, box());
        mark.current.style.left = `${part.left * 100}%`;
        mark.current.style.top = `${part.top * 100}%`;
        mark.current.style.width = `${(part.right - part.left) * 100}%`;
        mark.current.style.height = `${(part.bottom - part.top) * 100}%`;
      }
      setScale(next.scale);
      setAtMax(next.scale >= max() - 0.01);
    },
    [box, frame, mark, max],
  );
  // The mini map appears with the first zoom, and the photo's area can change with it.
  const zoomed = scale > 1;
  useEffect(() => {
    if (zoomed) draw(held(view.current, box()), frame.current?.classList.contains('free') ?? false);
  }, [zoomed, box, draw, frame]);
  /** A file arrived: the largest zoom may have grown. */
  const measure = useCallback(() => setAtMax(view.current.scale >= max() - 0.01), [max]);

  const reset = useCallback(() => {
    fingers.current.clear();
    gesture.current = null;
    draw(FITTED);
  }, [draw]);

  const toScale = (next: number, client?: Finger) => {
    const middle = middleOf(stage.current);
    const { area } = box();
    const x = client === undefined ? (area.left + area.right) / 2 : client.x - middle.x;
    const y = client === undefined ? (area.top + area.bottom) / 2 : client.y - middle.y;
    // The middle of the area is the middle of the photo while it is fitted.
    const from = client === undefined && view.current.scale === 1 ? { x: 0, y: 0 } : { x, y };
    draw(held(scaledAt(view.current, Math.min(next, max()), from.x, from.y), box()));
  };
  /** The next step; answers the new scale. A finger or mouse that holds the photo lets go of it. */
  const step = (direction: 1 | -1): number => {
    gesture.current = null;
    toScale(stepScale(view.current.scale, direction, max()));
    return view.current.scale;
  };
  const toggle = (client: Finger) => {
    if (view.current.scale > 1) draw(FITTED);
    else toScale(CLOSE_LOOK, client);
  };
  /** Moves what is seen by a part of the area: right shows more of the right side. */
  const pan = (right: number, down: number) => {
    const { area } = box();
    const { scale: kept, x, y } = view.current;
    draw(
      held(
        {
          scale: kept,
          x: x - right * (area.right - area.left),
          y: y - down * (area.bottom - area.top),
        },
        box(),
      ),
    );
  };
  /** Puts a point of the photo (0 to 1) in the middle, for a press on the mini map. */
  const centre = (left: number, top: number) => {
    const { width, height, area } = box();
    const { scale: kept } = view.current;
    draw(
      held(
        {
          scale: kept,
          x: (area.left + area.right) / 2 - (left - 0.5) * width * kept,
          y: (area.top + area.bottom) / 2 - (top - 0.5) * height * kept,
        },
        box(),
      ),
    );
  };

  // A size that changes (the window, a turned phone) changes what 100% is: back to fitted.
  useEffect(() => {
    const node = stage.current;
    if (!open || node === null || typeof ResizeObserver === 'undefined') return;
    let first = true;
    const observer = new ResizeObserver(() => {
      if (!first && view.current.scale > 1) reset();
      first = false;
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [open, stage, reset]);

  // Ctrl and the wheel, which is also a trackpad's pinch. The browser would zoom the page, and only a
  // listener that is not passive can stop that.
  const wheel = useRef<(event: WheelEvent) => void>(() => undefined);
  useEffect(() => {
    wheel.current = (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const by = Math.exp(-between(event.deltaY, 50) / 100);
      const next = Math.min(max(), Math.max(1, view.current.scale * by));
      if (next <= 1) draw(FITTED);
      else {
        const middle = middleOf(stage.current);
        const x = event.clientX - middle.x;
        const y = event.clientY - middle.y;
        draw(held(scaledAt(view.current, next, x, y), box()), true);
      }
    };
  });
  useEffect(() => {
    const node = stage.current;
    if (!open || node === null) return;
    const listen = (event: WheelEvent) => wheel.current(event);
    node.addEventListener('wheel', listen, { passive: false });
    return () => node.removeEventListener('wheel', listen);
  }, [open, stage]);

  // While the browser itself has the page zoomed in, the fingers are the browser's.
  const [pageZoomed, setPageZoomed] = useState(false);
  useEffect(() => {
    const port = window.visualViewport;
    if (!open || port === null || port === undefined) return;
    const update = () => setPageZoomed(port.scale > 1.01);
    update();
    port.addEventListener('resize', update);
    return () => port.removeEventListener('resize', update);
  }, [open]);

  const fingers = useRef(new Map<number, Finger>());
  const gesture = useRef<Gesture | null>(null);
  const lastTap = useRef<(Finger & { readonly at: number }) | null>(null);

  const begin = (kind: Gesture['kind'], from: Finger, distance = 0) => {
    gesture.current = { kind, from, view: view.current, distance, moves: [] };
  };
  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    const touch = event.pointerType !== 'mouse';
    // Button 0 is a finger, the tip of a pen and the main mouse button.
    if ((touch && pageZoomed) || event.button !== 0) return;
    // Keeps the moves coming when the pointer leaves the photo. A test browser may not have it.
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const finger = { x: event.clientX, y: event.clientY };
    fingers.current.set(event.pointerId, finger);
    if (fingers.current.size === 1) begin('press', { ...finger });
    else if (fingers.current.size === 2) {
      const [a, b] = [...fingers.current.values()] as [Finger, Finger];
      // A swipe that gets a second finger is a pinch from the photo's own place.
      if (view.current.scale <= 1) draw(FITTED, true);
      begin('pinch', midpoint(a, b), Math.hypot(a.x - b.x, a.y - b.y));
      lastTap.current = null;
    }
  };
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const finger = fingers.current.get(event.pointerId);
    const now = gesture.current;
    if (finger === undefined) return;
    // Also without a gesture (a zoom button ended it): a second finger starts from here.
    finger.x = event.clientX;
    finger.y = event.clientY;
    if (now === null) return;
    if (now.kind === 'pinch') {
      const [a, b] = [...fingers.current.values()];
      if (a === undefined || b === undefined || now.distance === 0) return;
      const middle = middleOf(stage.current);
      const to = midpoint(a, b);
      const wanted = (now.view.scale * Math.hypot(a.x - b.x, a.y - b.y)) / now.distance;
      const next = scaledAt(
        now.view,
        Math.min(max(), Math.max(LEAST_PINCH, wanted)),
        now.from.x - middle.x,
        now.from.y - middle.y,
      );
      draw(
        held({ ...next, x: next.x + to.x - now.from.x, y: next.y + to.y - now.from.y }, box()),
        true,
      );
      return;
    }
    const dx = finger.x - now.from.x;
    const dy = finger.y - now.from.y;
    const mouse = event.pointerType === 'mouse';
    if (now.kind === 'press') {
      if (Math.hypot(dx, dy) <= (mouse ? SLOP.mouse : SLOP.touch)) return;
      if (view.current.scale > 1) now.kind = 'pan';
      else if (mouse) now.kind = 'none';
      else if (Math.abs(dx) > Math.abs(dy))
        now.kind = now.from.x < EDGE || now.from.x > window.innerWidth - EDGE ? 'none' : 'turn';
      else now.kind = dy > 0 ? 'pull' : 'none';
    }
    now.moves = [...now.moves.slice(-5), { at: event.timeStamp, x: finger.x, y: finger.y }];
    if (now.kind === 'pan')
      draw(held({ ...now.view, x: now.view.x + dx, y: now.view.y + dy }, box()), true);
    else if (now.kind === 'turn') {
      // The first and the last photo give way a little and spring back.
      const free = onTurn(dx < 0 ? 1 : -1, false);
      draw({ scale: 1, x: free ? dx : dx / 4, y: 0 }, true);
    } else if (now.kind === 'pull') draw({ scale: 1, x: 0, y: Math.max(0, dy) }, true);
  };
  const lift = (event: PointerEvent<HTMLElement>, cancelled: boolean) => {
    const finger = fingers.current.get(event.pointerId);
    const now = gesture.current;
    if (finger === undefined) return;
    fingers.current.delete(event.pointerId);
    if (now === null) return;
    if (now.kind === 'pinch') {
      const [left, right] = fingers.current.values();
      if (left !== undefined && right !== undefined) {
        // Of three fingers two stay: the pinch goes on from where they are.
        begin('pinch', midpoint(left, right), Math.hypot(left.x - right.x, left.y - right.y));
        return;
      }
      if (view.current.scale < 1.02) draw(FITTED);
      if (left !== undefined) {
        // The finger that stays goes on moving the photo.
        begin(view.current.scale > 1 ? 'pan' : 'none', { ...left });
      } else {
        draw(view.current);
        gesture.current = null;
      }
      return;
    }
    if (fingers.current.size > 0) return;
    gesture.current = null;
    const dx = finger.x - now.from.x;
    const dy = finger.y - now.from.y;
    const speed = speedOf(now.moves, event.timeStamp);
    if (now.kind === 'turn' || now.kind === 'pull') {
      const direction = dx < 0 ? 1 : -1;
      const width = stage.current?.clientWidth ?? 0;
      const turns =
        now.kind === 'turn' &&
        !cancelled &&
        (Math.abs(dx) > width * TURN.part || -direction * speed.x > TURN.speed) &&
        onTurn(direction, true);
      if (turns) return;
      if (now.kind === 'pull' && !cancelled && dy > 0 && (dy > PULL.px || speed.y > PULL.speed)) {
        onPull();
        return;
      }
      draw(FITTED);
      return;
    }
    if (now.kind === 'pan') draw(view.current);
    if (now.kind !== 'press' || cancelled) return;
    const rect = frame.current?.getBoundingClientRect();
    const onPhoto =
      rect !== undefined &&
      finger.x >= rect.left &&
      finger.x <= rect.right &&
      finger.y >= rect.top &&
      finger.y <= rect.bottom;
    if (event.pointerType === 'mouse') {
      if (onPhoto || view.current.scale > 1) toggle(finger);
      return;
    }
    // One tap does nothing: a buyer taps to see whether the photo reacts, and does not expect a jump.
    const last = lastTap.current;
    if (
      last !== null &&
      event.timeStamp - last.at <= DOUBLE_TAP.ms &&
      Math.hypot(finger.x - last.x, finger.y - last.y) <= DOUBLE_TAP.px
    ) {
      lastTap.current = null;
      if (onPhoto || view.current.scale > 1) toggle(finger);
    } else lastTap.current = { ...finger, at: event.timeStamp };
  };

  return {
    scale,
    zoomed,
    atMax,
    pageZoomed,
    reset,
    step,
    pan,
    centre,
    measure,
    fit: () => {
      gesture.current = null;
      draw(FITTED);
    },
    gestures: {
      onPointerDown,
      onPointerMove,
      onPointerUp: (event: PointerEvent<HTMLElement>) => lift(event, false),
      onPointerCancel: (event: PointerEvent<HTMLElement>) => lift(event, true),
    },
  };
}

const between = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value));

const midpoint = (a: Finger, b: Finger): Finger => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

function middleOf(node: Element | null): Finger {
  const rect = node?.getBoundingClientRect();
  return rect === undefined
    ? { x: 0, y: 0 }
    : { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/** CSS pixels a millisecond over the last moves; nothing after a finger that stood still. */
function speedOf(moves: Gesture['moves'], end: number): Finger {
  const recent = moves.filter((move) => end - move.at <= 100);
  const first = recent[0];
  const last = recent.at(-1);
  if (first === undefined || last === undefined || last.at === first.at) return { x: 0, y: 0 };
  const time = last.at - first.at;
  return { x: (last.x - first.x) / time, y: (last.y - first.y) / time };
}
