'use client';

import { Button, Dialog } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { ImageCrop } from '../../categories/image-prepare.ts';
import {
  CROP_SHAPES,
  croppedSize,
  isPhoneShape,
  largestFrame,
  MIN_FRAME_SCALE,
  movedCrop,
  scaledCrop,
  tooSmallToSend,
  type CropShape,
} from './slide-crop.ts';

/** The widest the picture is drawn in the dialog. */
const DRAWN_WIDTH = 960;
/** One press of an arrow key moves the frame by this part of the picture; with Shift, ten times. */
const STEP = 0.01;

type Loaded =
  | { readonly kind: 'loading' }
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'ready'; readonly bitmap: ImageBitmap };

/**
 * Choose the part of a picture to send (slider PR 2.2). The frame has the shape the library stores
 * (wide 8:3, tall 4:5 for a phone picture, square to 4:3 for a whole popup) and starts as large as the picture allows, in its
 * middle: what the library did by itself before. It is moved by dragging or by the arrow keys and
 * made smaller with Frame size. A part narrower than the library takes cannot be used.
 */
export function CropDialog({
  file,
  shape,
  onUse,
  onCancel,
}: {
  readonly file: File;
  readonly shape: CropShape;
  readonly onUse: (crop: ImageCrop) => void;
  readonly onCancel: () => void;
}) {
  const t = useTranslations('content.sliders.picture.crop');
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  const [crop, setCrop] = useState<ImageCrop | null>(null);
  const [scale, setScale] = useState(1);
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    let live = true;
    let bitmap: ImageBitmap | null = null;
    createImageBitmap(file, { imageOrientation: 'from-image' }).then(
      (made) => {
        if (!live) {
          made.close();
          return;
        }
        bitmap = made;
        setLoaded({ kind: 'ready', bitmap: made });
        setCrop(scaledCrop(made.width, made.height, shape, 1));
      },
      () => live && setLoaded({ kind: 'unreadable' }),
    );
    return () => {
      live = false;
      bitmap?.close();
    };
  }, [file, shape]);

  useEffect(() => {
    const target = canvas.current;
    if (loaded.kind !== 'ready' || target === null) return;
    const { bitmap } = loaded;
    const factor = Math.min(1, DRAWN_WIDTH / bitmap.width);
    target.width = Math.max(1, Math.round(bitmap.width * factor));
    target.height = Math.max(1, Math.round(bitmap.height * factor));
    target.getContext('2d')?.drawImage(bitmap, 0, 0, target.width, target.height);
  }, [loaded]);

  const ready = loaded.kind === 'ready' ? loaded.bitmap : null;
  const size =
    ready === null || crop === null ? null : croppedSize(crop, ready.width, ready.height);
  const tooSmall = size !== null && tooSmallToSend(size, shape);
  const min = CROP_SHAPES[shape].minWidth;
  // A picture whose largest frame is already too narrow: no frame size helps.
  const largestWidth =
    ready === null ? 0 : largestFrame(ready.width, ready.height, shape).width * ready.width;

  const move = (dx: number, dy: number) =>
    setCrop((now) => (now === null ? now : movedCrop(now, dx, dy)));

  function onPointerDown(event: PointerEvent<HTMLButtonElement>) {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY };
  }
  function onPointerMove(event: PointerEvent<HTMLButtonElement>) {
    const from = drag.current;
    const area = box.current?.getBoundingClientRect();
    if (from === null || area === undefined || area.width === 0 || area.height === 0) return;
    drag.current = { x: event.clientX, y: event.clientY };
    move((event.clientX - from.x) / area.width, (event.clientY - from.y) / area.height);
  }
  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const step = event.shiftKey ? STEP * 10 : STEP;
    const by: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const delta = by[event.key];
    if (delta === undefined) return;
    event.preventDefault();
    move(...delta);
  }

  const percent = (value: number) => `${value * 100}%`;
  return (
    <Dialog
      open
      title={isPhoneShape(shape) ? t('title-phone') : t('title')}
      onClose={onCancel}
      actions={
        <>
          <Button type="button" variant="secondary" onClick={onCancel}>
            {t('cancel')}
          </Button>
          <Button
            type="button"
            disabled={crop === null || tooSmall}
            onClick={() => crop !== null && onUse(crop)}
          >
            {t('use')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {loaded.kind === 'unreadable' ? (
          <p role="alert" className="m-0 text-sm text-critical-fg">
            {t('unreadable')}
          </p>
        ) : (
          <>
            <p className="m-0 text-sm text-fg-muted">
              {t(isPhoneShape(shape) ? 'help-phone' : shape === 'popup' ? 'help-popup' : 'help')}
            </p>
            {/* The picture is never mirrored: left is the picture's left in every language. */}
            <div
              ref={box}
              dir="ltr"
              className="relative w-full touch-none overflow-hidden rounded-md bg-muted select-none"
            >
              <canvas ref={canvas} className="block h-auto w-full" aria-hidden="true" />
              {crop === null ? null : (
                <>
                  <div
                    className="pointer-events-none absolute inset-x-0 top-0 bg-scrim"
                    style={{ height: percent(crop.y) }}
                  />
                  <div
                    className="pointer-events-none absolute inset-x-0 bottom-0 bg-scrim"
                    style={{ height: percent(1 - crop.y - crop.height) }}
                  />
                  <div
                    className="pointer-events-none absolute start-0 bg-scrim"
                    style={{
                      top: percent(crop.y),
                      height: percent(crop.height),
                      width: percent(crop.x),
                    }}
                  />
                  <div
                    className="pointer-events-none absolute end-0 bg-scrim"
                    style={{
                      top: percent(crop.y),
                      height: percent(crop.height),
                      width: percent(1 - crop.x - crop.width),
                    }}
                  />
                  {/* The frame and the dim around it stay dark and light in both themes: they sit on
                      the picture, not on the page. */}
                  <button
                    type="button"
                    aria-label={t('frame', {
                      x: Math.round(crop.x * 100),
                      y: Math.round(crop.y * 100),
                    })}
                    className="absolute cursor-move border-2 border-on-showcase bg-transparent p-0 outline-none focus-visible:ring-4 focus-visible:ring-accent"
                    style={{
                      left: percent(crop.x),
                      top: percent(crop.y),
                      width: percent(crop.width),
                      height: percent(crop.height),
                    }}
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={() => void (drag.current = null)}
                    onPointerCancel={() => void (drag.current = null)}
                    onKeyDown={onKeyDown}
                  />
                </>
              )}
            </div>
            <label className="flex flex-col gap-1 text-sm text-fg">
              <span className="font-medium">{t('size')}</span>
              <input
                type="range"
                className="accent-accent"
                min={Math.round(MIN_FRAME_SCALE * 100)}
                max={100}
                step={1}
                value={Math.round(scale * 100)}
                disabled={ready === null}
                onChange={(event) => {
                  const next = Number(event.target.value) / 100;
                  setScale(next);
                  if (ready !== null) {
                    setCrop((now) =>
                      scaledCrop(ready.width, ready.height, shape, next, now ?? undefined),
                    );
                  }
                }}
              />
            </label>
            {size === null ? null : tooSmall ? (
              <p role="alert" className="m-0 text-sm text-critical-fg">
                {largestWidth < min
                  ? t('too-small-picture', { width: Math.round(largestWidth), min })
                  : t('too-small', { width: size.width, min })}
              </p>
            ) : (
              <p className="m-0 text-sm text-fg-muted" aria-live="polite">
                {t('result', { width: size.width, height: size.height })}
              </p>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
