'use client';

import { useTranslations } from 'next-intl';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { Icon } from '../icons/icon.tsx';
import { usePageWindow } from '../shell/store-context.tsx';
import { PhotoImage } from '../storefront/photo-image.tsx';
import type { PhotoSet, ZoomPhoto } from '../storefront/photos.ts';
import { useWindowEntry } from './use-window-entry.ts';

/** How much bigger than the fitted photo the zoomed photo is at least (a 2048 px file may be less). */
const MIN_ZOOM = 2;

/** One photo of the lightbox: the page's own files and the zoom size. */
export interface LightboxPhoto {
  readonly src: string;
  readonly thumb: string;
  readonly set: PhotoSet | undefined;
  readonly zoom: ZoomPhoto;
}

/**
 * The lightbox of the product photos: a modal dialog over the dimmed page. From the desktop
 * breakpoint it is a panel with the photo in a tinted frame and a side column (name, seller,
 * thumbnails, price and Add to cart); below, it fills the screen with the thumbnails and a buy bar
 * under the photo. Each photo opens at once with the file the page already has, and the zoom size
 * (up to 2048 px) covers it when it arrives. Zoom in, a click or a tap shows it at full size around
 * that point, and the buyer pans by scrolling. Close, Escape, the browser's Back and a press beside
 * the panel close it.
 */
export function PhotoZoom({
  name,
  photos,
  start,
  sizes = '100vw',
  seller,
  buy,
  onClose,
  onFail,
}: {
  readonly name: string;
  readonly photos: readonly LightboxPhoto[];
  /** The photo to show first; null: the view is closed. */
  readonly start: number | null;
  /** The `sizes` the page asked its photos with, so the browser reuses the files it has. */
  readonly sizes?: string;
  /** Who sells it, under the name (desktop layout). */
  readonly seller?: ReactNode;
  /** Price and Add to cart. */
  readonly buy?: ReactNode;
  /** The view closed, with the photo it was on; `followed`: by a link to a part of the page. */
  readonly onClose: (index: number, followed: boolean) => void;
  /** Neither file of a photo could be loaded. */
  readonly onFail?: (src: string) => void;
}) {
  const t = useTranslations('product');
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const thumbs = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [index, setIndex] = useState(start ?? 0);
  /** The zoomed photo's width in CSS pixels and the point (0 to 1) to centre; null: fitted. */
  const [zoom, setZoom] = useState<{
    readonly width: number;
    readonly x: number;
    readonly y: number;
  } | null>(null);
  const open = start !== null;

  useEffect(() => {
    const node = dialog.current;
    if (node === null) return;
    if (start === null) {
      if (node.open) node.close();
      return;
    }
    setIndex(start);
    setZoom(null);
    if (!node.open && typeof node.showModal === 'function') {
      node.showModal();
      // The name, not the first button: a screen reader starts there and no button looks chosen.
      title.current?.focus();
    }
  }, [start]);

  // After zooming in, scroll so the point the buyer chose is in the middle of the view.
  useLayoutEffect(() => {
    const area = stage.current;
    const box = frame.current;
    if (zoom === null || area === null || box === null) return;
    area.scrollLeft = zoom.x * box.offsetWidth - area.clientWidth / 2;
    area.scrollTop = zoom.y * box.offsetHeight - area.clientHeight / 2;
  }, [zoom]);

  usePageWindow(open);
  useScrollLock(open);
  const entry = useWindowEntry(open, () => dialog.current?.close());

  const count = photos.length;
  const at = Math.min(index, Math.max(0, count - 1));
  const photo = photos[at];
  // Every photo failed, here or on the page behind: nothing left to show.
  useEffect(() => {
    if (open && count === 0 && dialog.current?.open === true) dialog.current.close();
  }, [open, count]);
  // The current thumbnail stays in view in a row that scrolls.
  useEffect(() => {
    if (!open) return;
    const current = thumbs.current?.children[at];
    if (typeof current?.scrollIntoView === 'function')
      current.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [open, at]);

  const show = (next: number) => {
    setIndex(next);
    setZoom(null);
  };
  const go = (step: number) => {
    if (count > 1) show((at + step + count) % count);
  };
  const zoomIn = (clientX?: number, clientY?: number) => {
    const box = frame.current;
    if (box === null) return;
    const rect = box.getBoundingClientRect();
    const files = [...box.querySelectorAll('img')].map((img) => img.naturalWidth);
    const point = (value: number | undefined, from: number, size: number) =>
      value === undefined || size <= 0 ? 0.5 : Math.min(1, Math.max(0, (value - from) / size));
    setZoom({
      width: Math.max(...files, Math.round(rect.width * MIN_ZOOM)),
      x: point(clientX, rect.left, rect.width),
      y: point(clientY, rect.top, rect.height),
    });
  };
  const rtl = () => dialog.current !== null && getComputedStyle(dialog.current).direction === 'rtl';
  // A press that starts or ends in the panel (a drag that slips out of it) never closes the view.
  const pressed = useRef({ down: false, up: false });
  const followed = useRef(false);

  return (
    <dialog
      ref={dialog}
      className="gzoom"
      aria-labelledby={titleId}
      onClose={() => {
        entry.leave();
        onClose(at, followed.current);
        followed.current = false;
      }}
      onPointerDown={(event) => {
        pressed.current = { down: event.target === dialog.current, up: false };
      }}
      onPointerUp={(event) => {
        pressed.current.up = event.target === dialog.current;
      }}
      onClick={(event) => {
        const outside = pressed.current.down && pressed.current.up;
        pressed.current = { down: false, up: false };
        if (event.target === dialog.current) {
          if (outside) dialog.current.close();
          return;
        }
        entry.follow(event, () => {
          followed.current = true;
          dialog.current?.close();
        });
      }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        // With a modifier the key is the browser's (Alt and an arrow goes back a page).
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        // While zoomed in, the arrows pan the photo (the browser scrolls the view).
        if (zoom !== null) return;
        if ((event.target as Element).closest('.gzoom-buy') !== null) return;
        event.preventDefault();
        const forward = event.key === 'ArrowRight' ? !rtl() : rtl();
        go(forward ? 1 : -1);
        // From a thumbnail the focus goes along to the one that is now current.
        if (thumbs.current?.contains(event.target as Element) === true) {
          const next = (at + (forward ? 1 : -1) + count) % count;
          (thumbs.current.children[next] as HTMLElement | undefined)?.focus();
        }
      }}
    >
      <div className="gzoom-panel">
        <div className="gzoom-head">
          <div className="gzoom-name">
            <h2 id={titleId} ref={title} tabIndex={-1}>
              <bdi>{name}</bdi>
            </h2>
            {open && seller !== undefined ? <div className="gzoom-seller">{seller}</div> : null}
          </div>
          <button
            type="button"
            className="gzoom-btn gzoom-close"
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
          role="group"
          aria-label={
            count > 1 ? t('photo-of', { index: at + 1, total: count }) : t('photo-gallery')
          }
          tabIndex={0}
        >
          {/* Only while open: an image in a closed dialog is still downloaded by the browser. */}
          {photo === undefined || !open ? null : (
            <Frame
              key={photo.src}
              frame={frame}
              photo={photo}
              sizes={sizes}
              alt={count > 1 ? t('photo-alt', { name, index: at + 1 }) : name}
              width={zoom?.width}
              onFail={onFail}
              onPress={(x, y) => (zoom === null ? zoomIn(x, y) : setZoom(null))}
            />
          )}
        </div>
        {count > 1 ? (
          <>
            <p className="gzoom-count num" aria-hidden="true">
              <bdi>{t('photo-count', { index: at + 1, total: count })}</bdi>
            </p>
            <p className="sr-only" role="status">
              {open ? t('photo-of', { index: at + 1, total: count }) : null}
            </p>
            <button
              type="button"
              className="gzoom-btn gzoom-prev"
              aria-label={t('zoom-previous')}
              onClick={() => go(-1)}
            >
              <Icon name="chevl" />
            </button>
            <button
              type="button"
              className="gzoom-btn gzoom-next"
              aria-label={t('zoom-next')}
              onClick={() => go(1)}
            >
              <Icon name="chevr" />
            </button>
          </>
        ) : null}
        <button
          type="button"
          className="gzoom-btn gzoom-scale"
          aria-label={t(zoom === null ? 'zoom-in' : 'zoom-out')}
          onClick={() => (zoom === null ? zoomIn() : setZoom(null))}
        >
          <Icon name={zoom === null ? 'plus' : 'minus'} />
        </button>
        <div className="gzoom-foot">
          {count > 1 && open ? (
            <div className="gzoom-ths" role="group" aria-label={t('photos')} ref={thumbs}>
              {photos.map((shot, i) => (
                <button
                  key={shot.src}
                  type="button"
                  aria-label={t('photo', { index: i + 1 })}
                  aria-current={i === at ? 'true' : undefined}
                  onClick={() => show(i)}
                >
                  <img src={shot.thumb} alt="" width={64} height={64} decoding="async" />
                </button>
              ))}
            </div>
          ) : null}
          {open && buy !== undefined ? <div className="gzoom-buy">{buy}</div> : null}
        </div>
      </div>
    </dialog>
  );
}

/** One photo: the page's file at once, the zoom file over it when it arrives. */
function Frame({
  frame,
  photo,
  sizes,
  alt,
  width,
  onFail,
  onPress,
}: {
  readonly frame: React.RefObject<HTMLDivElement | null>;
  readonly photo: LightboxPhoto;
  readonly sizes: string;
  readonly alt: string;
  /** The zoomed width; absent: fitted. */
  readonly width: number | undefined;
  readonly onFail: ((src: string) => void) | undefined;
  readonly onPress: (clientX: number, clientY: number) => void;
}) {
  const known = photo.set === undefined ? undefined : photo.set.width / photo.set.height;
  const [ratio, setRatio] = useState(known);
  // Which of the two files could not be loaded; the photo is lost only when both are.
  const [lost, setLost] = useState({ page: false, zoom: false });
  useEffect(() => {
    if (lost.page && lost.zoom) onFail?.(photo.src);
    // Told once, when the second file fails.
  }, [lost]);
  const measure = (img: HTMLImageElement) => {
    if (known === undefined && img.naturalWidth > 0 && img.naturalHeight > 0)
      setRatio(img.naturalWidth / img.naturalHeight);
  };
  const style: CSSProperties & Record<'--ar', number> = {
    '--ar': ratio ?? 1,
    ...(width === undefined ? {} : { inlineSize: `${width}px` }),
  };
  return (
    <div
      ref={frame}
      className="gzoom-photo"
      style={style}
      onClick={(event) => onPress(event.clientX, event.clientY)}
    >
      {lost.page ? null : (
        <PhotoImage
          src={photo.src}
          set={photo.set}
          sizes={sizes}
          alt={lost.zoom ? alt : ''}
          decoding="async"
          draggable={false}
          onLoad={(event) => measure(event.currentTarget)}
          onError={() => setLost((was) => ({ ...was, page: true }))}
        />
      )}
      {lost.zoom ? null : (
        <picture>
          {photo.zoom.sources.map((source) => (
            <source key={source.type} type={source.type} srcSet={source.srcSet} />
          ))}
          <img
            src={photo.zoom.src}
            alt={alt}
            decoding="async"
            draggable={false}
            onLoad={(event) => measure(event.currentTarget)}
            onError={() => setLost((was) => ({ ...was, zoom: true }))}
          />
        </picture>
      )}
    </div>
  );
}

/** The page behind stays where it is, without a jump where the scrollbar takes room. */
function useScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const root = document.documentElement;
    const { overflow, scrollbarGutter } = root.style;
    if (window.innerWidth > root.clientWidth) root.style.scrollbarGutter = 'stable';
    root.style.overflow = 'hidden';
    return () => {
      root.style.overflow = overflow;
      root.style.scrollbarGutter = scrollbarGutter;
    };
  }, [active]);
}
