'use client';

import { useTranslations } from 'next-intl';
import { useId, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { focusAt } from './slide-crop.ts';
import type { PictureFocus } from './slider-types.ts';

/** One press of an arrow key moves the point by this many percent; with Shift, ten. */
const STEP = 2;
/** A touch that moves less than this many pixels is a tap. */
const TAP_SLOP = 10;

/**
 * The point of a picture that must stay in view (slider PR 2.2): the picture whole, with a ring on
 * the point. A press or a drag on the picture puts the ring there; the ring itself moves with the
 * arrow keys. The site keeps this point in view whatever the shape of the slide's frame.
 */
export function FocusField({
  src,
  focus,
  label,
  disabled,
  tall = false,
  help,
  widthClass,
  children,
  onChange,
}: {
  readonly src: string;
  readonly focus: PictureFocus;
  readonly label: string;
  readonly disabled: boolean;
  /** A tall phone picture: drawn narrower. */
  readonly tall?: boolean;
  /** Other words than a slide's, for another kind of picture. */
  readonly help?: string;
  /** The width classes of the picture, instead of a slide's. */
  readonly widthClass?: string;
  /** Drawn over the picture, under the ring (the frames the site cuts); it takes no press. */
  readonly children?: ReactNode;
  readonly onChange: (focus: PictureFocus) => void;
}) {
  const t = useTranslations('content.sliders.picture');
  const helpId = useId();
  const box = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  /** Where a touch on the picture started: a tap moves the point, a swipe scrolls the page. */
  const tap = useRef<{ x: number; y: number } | null>(null);

  function pointAt(event: PointerEvent<HTMLElement>) {
    const area = box.current?.getBoundingClientRect();
    if (area === undefined || area.width === 0 || area.height === 0) return;
    onChange(
      focusAt(
        ((event.clientX - area.left) / area.width) * 100,
        ((event.clientY - area.top) / area.height) * 100,
      ),
    );
  }
  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const step = event.shiftKey ? STEP * 5 : STEP;
    const by: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const delta = by[event.key];
    if (delta === undefined) return;
    event.preventDefault();
    onChange(focusAt(focus.x + delta[0], focus.y + delta[1]));
  }

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-sm font-medium text-fg">{label}</span>
      {/* The picture is never mirrored: left is the picture's left in every language. */}
      <div
        ref={box}
        dir="ltr"
        className={`relative touch-pan-y overflow-hidden rounded-md bg-muted select-none ${
          disabled ? '' : 'cursor-crosshair'
        } ${widthClass ?? (tall ? 'w-40' : 'w-full max-w-sm')}`}
        onPointerDown={(event) => {
          if (disabled) return;
          // On a touch screen the picture is as wide as the panel: dragging on it would take the
          // page's scroll away. A touch only moves the point when it ends where it began (a tap);
          // the ring itself can still be dragged.
          if (event.pointerType === 'touch') {
            tap.current = { x: event.clientX, y: event.clientY };
            return;
          }
          event.currentTarget.setPointerCapture(event.pointerId);
          dragging.current = true;
          pointAt(event);
        }}
        onPointerMove={(event) => dragging.current && pointAt(event)}
        onPointerUp={(event) => {
          const start = tap.current;
          tap.current = null;
          dragging.current = false;
          if (
            start !== null &&
            Math.abs(event.clientX - start.x) < TAP_SLOP &&
            Math.abs(event.clientY - start.y) < TAP_SLOP
          ) {
            pointAt(event);
          }
        }}
        onPointerCancel={() => {
          tap.current = null;
          dragging.current = false;
        }}
      >
        <img src={src} alt="" draggable={false} className="block h-auto w-full" />
        {children}
        <button
          type="button"
          disabled={disabled}
          aria-label={t('focus-ring', { x: focus.x, y: focus.y })}
          aria-describedby={helpId}
          // Light ring with a dark edge in both themes: it sits on the picture, not on the page.
          className="absolute size-8 -translate-x-1/2 -translate-y-1/2 touch-none rounded-full border-4 border-on-showcase bg-transparent shadow outline-none ring-2 ring-scrim focus-visible:ring-4 focus-visible:ring-accent"
          style={{ left: `${focus.x}%`, top: `${focus.y}%` }}
          onPointerDown={(event) => {
            if (disabled) return;
            // The ring is dragged with any pointer, a finger too; the picture is not scrolled then.
            event.stopPropagation();
            box.current?.setPointerCapture(event.pointerId);
            dragging.current = true;
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <span id={helpId} className="text-sm text-fg-muted">
        {help ?? t('focus-help')}
      </span>
    </div>
  );
}
