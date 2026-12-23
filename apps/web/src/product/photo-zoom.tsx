'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '../icons/icon.tsx';
import { usePageWindow } from '../shell/store-context.tsx';
import type { ZoomPhoto } from '../storefront/photos.ts';

/** How much bigger than the fitted photo the zoomed photo is at least (a 2048 px file may be less). */
const MIN_ZOOM = 2;

/**
 * The enlarged view of the product photos (photo studio 3f): a modal dialog over the page with the
 * zoom size (up to 2048 px; the API answers with `large` for a photo without one). The photo first
 * fits the screen; Zoom in, a click or a tap on the photo shows it at full size around that point,
 * and the buyer pans by scrolling or dragging with a finger. Previous and Next (and the arrow keys)
 * move between photos; Escape, Close and a click on the backdrop close it, and the focus goes back
 * where it was (the browser's own dialog behaviour).
 */
export function PhotoZoom({
  name,
  photos,
  start,
  onClose,
}: {
  readonly name: string;
  readonly photos: readonly ZoomPhoto[];
  /** The photo to show first; null: the view is closed. */
  readonly start: number | null;
  readonly onClose: () => void;
}) {
  const t = useTranslations('product');
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const titleId = useId();
  const [index, setIndex] = useState(start ?? 0);
  /** The zoomed photo's width in CSS pixels and the point (0 to 1) to centre; null: fitted. */
  const [zoom, setZoom] = useState<{
    readonly width: number;
    readonly x: number;
    readonly y: number;
  } | null>(null);

  useEffect(() => {
    const node = dialog.current;
    if (node === null) return;
    if (start === null) {
      if (node.open) node.close();
      return;
    }
    setIndex(start);
    setZoom(null);
    if (!node.open && typeof node.showModal === 'function') node.showModal();
  }, [start]);

  // After zooming in, scroll so the point the buyer chose is in the middle of the view.
  useLayoutEffect(() => {
    const area = stage.current;
    const img = image.current;
    if (zoom === null || area === null || img === null) return;
    area.scrollLeft = zoom.x * img.offsetWidth - area.clientWidth / 2;
    area.scrollTop = zoom.y * img.offsetHeight - area.clientHeight / 2;
  }, [zoom]);

  usePageWindow(start !== null);

  const count = photos.length;
  const at = Math.min(index, Math.max(0, count - 1));
  const photo = photos[at];
  const go = (step: number) => {
    if (count < 2) return;
    setIndex((at + step + count) % count);
    setZoom(null);
  };
  /** The photo as drawn in the fitted view: the image box less the bands `contain` leaves. */
  const drawn = (img: HTMLImageElement) => {
    const box = img.getBoundingClientRect();
    const ratio =
      img.naturalWidth > 0 && img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : 1;
    const width = Math.min(box.width, box.height * ratio);
    const height = width / ratio;
    return {
      left: box.left + (box.width - width) / 2,
      top: box.top + (box.height - height) / 2,
      width,
      height,
    };
  };
  const zoomIn = (clientX?: number, clientY?: number) => {
    const img = image.current;
    if (img === null) return;
    const photoBox = drawn(img);
    const point = (value: number | undefined, start: number, size: number) =>
      value === undefined || size <= 0 ? 0.5 : Math.min(1, Math.max(0, (value - start) / size));
    setZoom({
      width: Math.max(img.naturalWidth, Math.round(photoBox.width * MIN_ZOOM)),
      x: point(clientX, photoBox.left, photoBox.width),
      y: point(clientY, photoBox.top, photoBox.height),
    });
  };
  const rtl = () => dialog.current !== null && getComputedStyle(dialog.current).direction === 'rtl';

  return (
    <dialog
      ref={dialog}
      className="gzoom"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        // A click on the backdrop (the dialog itself, not its content) closes it.
        if (event.target === dialog.current) dialog.current.close();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        // While zoomed in, the arrows pan the photo (the browser scrolls the view).
        if (zoom !== null) return;
        event.preventDefault();
        const forward = event.key === 'ArrowRight' ? !rtl() : rtl();
        go(forward ? 1 : -1);
      }}
    >
      <div className="gzoom-bar">
        <p id={titleId} className="gzoom-title">
          {count > 1 ? t('zoom-title', { name, index: at + 1, total: count }) : name}
        </p>
        <button
          type="button"
          className="gzoom-btn"
          // One name with a pressed state, so a screen reader does not announce the change twice.
          aria-label={t('zoom-in')}
          aria-pressed={zoom !== null}
          onClick={() => (zoom === null ? zoomIn() : setZoom(null))}
        >
          <Icon name={zoom === null ? 'plus' : 'minus'} />
        </button>
        <button
          type="button"
          className="gzoom-btn"
          aria-label={t('zoom-close')}
          onClick={() => dialog.current?.close()}
        >
          <Icon name="close" />
        </button>
      </div>
      {/* The photo has no text, so the view scrolls left to right in every language. */}
      <div
        ref={stage}
        className={zoom === null ? 'gzoom-stage' : 'gzoom-stage zoomed'}
        dir="ltr"
        tabIndex={zoom === null ? undefined : 0}
      >
        {/* Only while open: an image in a closed dialog is still downloaded by the browser. */}
        {photo === undefined || start === null ? null : (
          <picture key={photo.src}>
            {photo.sources.map((source) => (
              <source key={source.type} type={source.type} srcSet={source.srcSet} />
            ))}
            <img
              ref={image}
              src={photo.src}
              alt={count > 1 ? t('photo-alt', { name, index: at + 1 }) : name}
              decoding="async"
              style={zoom === null ? undefined : { inlineSize: `${zoom.width}px` }}
              onClick={(event) => {
                if (zoom !== null) {
                  setZoom(null);
                  return;
                }
                zoomIn(event.clientX, event.clientY);
              }}
            />
          </picture>
        )}
      </div>
      {count > 1 ? (
        <div className="gzoom-nav">
          <button
            type="button"
            className="gzoom-btn"
            aria-label={t('zoom-previous')}
            onClick={() => go(-1)}
          >
            <Icon name="chevl" />
          </button>
          <span className="gzoom-count num" aria-hidden="true">
            {t('photo-count', { index: at + 1, total: count })}
          </span>
          <button
            type="button"
            className="gzoom-btn"
            aria-label={t('zoom-next')}
            onClick={() => go(1)}
          >
            <Icon name="chevr" />
          </button>
        </div>
      ) : null}
    </dialog>
  );
}
