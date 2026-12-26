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
import { under } from '../shell/breakpoints.ts';
import { usePageWindow } from '../shell/store-context.tsx';
import { PhotoImage } from '../storefront/photo-image.tsx';
import type { PhotoSet, ZoomPhoto } from '../storefront/photos.ts';
import { usePhotoView } from './use-photo-view.ts';
import { useWindowEntry } from './use-window-entry.ts';

/** A phone or tablet held upright: zoomed in, the photo has the whole screen. */
const WHOLE_SCREEN = `${under('desktop')} and (min-height: 480px)`;

/** How long the touch hint shows. */
const HINT_MS = 4000;
/** Shown once a visit; nothing is kept in the browser for it. */
let hinted = false;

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
 * (up to 2048 px) covers it when it arrives. The zoom goes in steps to the file's real size (buttons,
 * keys, a click, a double tap, a pinch), with a mini map; see ./use-photo-view.ts. Close, Escape, the
 * browser's Back, a pull down and a press beside the panel close it.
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
  /**
   * The scale a button or key set last: the status line tells it while it is the scale on show, and
   * the photo otherwise. So a pinch is not read out at every move.
   */
  const [told, setTold] = useState<number | 'photo'>('photo');
  const open = start !== null;
  const count = photos.length;
  const at = Math.min(index, Math.max(0, count - 1));
  const photo = photos[at];
  /** Where the photo on show came from, for its slide in after a swipe. */
  const [from, setFrom] = useState<'left' | 'right' | null>(null);
  const rtl = () => dialog.current !== null && getComputedStyle(dialog.current).direction === 'rtl';
  const wholeScreen = useMedia(WHOLE_SCREEN);
  const map = useRef<HTMLSpanElement>(null);
  const zoom = usePhotoView({
    stage,
    frame,
    mark: map,
    open,
    wholePanel: wholeScreen,
    // A swipe stops at the first and the last photo; the buttons and keys go round.
    onTurn: (direction, commit) => {
      const next = at + (rtl() ? -direction : direction);
      if (next < 0 || next >= count) return false;
      if (commit) show(next, direction === 1 ? 'right' : 'left');
      return true;
    },
    onPull: () => dialog.current?.close(),
  });
  const { reset, zoomed } = zoom;
  const bars = zoomed && wholeScreen;
  const hint = useHint(open);

  useEffect(() => {
    const node = dialog.current;
    if (node === null) return;
    if (start === null) {
      if (node.open) node.close();
      return;
    }
    setIndex(start);
    setFrom(null);
    setTold('photo');
    reset();
    if (!node.open && typeof node.showModal === 'function') {
      node.showModal();
      // The name, not the first button: a screen reader starts there and no button looks chosen.
      title.current?.focus();
    }
  }, [start, reset]);

  // Another photo, also after this one failed to load, starts fitted.
  const src = photo?.src;
  useEffect(() => reset(), [src, reset]);
  // The bars that fade away take no focus with them.
  const foot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (bars && foot.current?.contains(document.activeElement) === true)
      stage.current?.focus({ preventScroll: true });
  }, [bars]);

  usePageWindow(open);
  useScrollLock(open);
  const entry = useWindowEntry(open, () => dialog.current?.close());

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

  const show = (next: number, side: 'left' | 'right' | null = null) => {
    setIndex(next);
    setFrom(side);
    setTold('photo');
    // The photo on show again, from its thumbnail: fitted.
    if (next === at) reset();
  };
  const go = (step: number) => {
    if (count > 1) show((at + step + count) % count);
  };
  const stepZoom = (direction: 1 | -1) => {
    setTold(zoom.step(direction));
  };
  const percent = Math.round(zoom.scale * 100);
  // Fitted, a phone shows only Zoom in: the focus of Zoom out goes there, not to nothing.
  const more = useRef<HTMLButtonElement>(null);
  const less = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!zoomed && less.current !== null && document.activeElement === less.current)
      if (getComputedStyle(less.current).display === 'none') more.current?.focus();
  }, [zoomed]);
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
        // With a modifier the key is the browser's (Alt and an arrow goes back a page, Ctrl and +
        // zooms the page).
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const target = event.target as Element;
        const act =
          target.closest('.gzoom-stage, .gzoom-scale') === null ? null : ZOOM_KEYS[event.key];
        if (act !== null && act !== undefined) {
          event.preventDefault();
          if (act === 0) {
            zoom.fit();
            setTold(1);
          } else stepZoom(act);
          return;
        }
        if (event.shiftKey || target.closest('.gzoom-buy') !== null) return;
        const move = zoomed ? PAN_KEYS[event.key] : undefined;
        if (move !== undefined) {
          event.preventDefault();
          zoom.pan(...move);
          return;
        }
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const forward = event.key === 'ArrowRight' ? !rtl() : rtl();
        go(forward ? 1 : -1);
        // From a thumbnail the focus goes along to the one that is now current.
        if (thumbs.current?.contains(target) === true) {
          const next = (at + (forward ? 1 : -1) + count) % count;
          (thumbs.current.children[next] as HTMLElement | undefined)?.focus();
        }
      }}
    >
      <div className={bars ? 'gzoom-panel whole' : 'gzoom-panel'}>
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
        {/* The photo has no text, so it moves the same way in every language. */}
        <div
          ref={stage}
          className={`gzoom-stage${zoomed ? ' zoomed' : ''}${zoom.pageZoomed ? ' page-zoomed' : ''}`}
          dir="ltr"
          role="group"
          aria-label={
            count > 1 ? t('photo-of', { index: at + 1, total: count }) : t('photo-gallery')
          }
          {...zoom.gestures}
          onPointerDown={(event) => {
            // A finger takes over from the slide of the last swipe.
            setFrom(null);
            zoom.gestures.onPointerDown(event);
          }}
          onAnimationEnd={() => setFrom(null)}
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
              from={from}
              onFail={onFail}
              onSize={zoom.measure}
            />
          )}
        </div>
        {count > 1 ? (
          <>
            <p className="gzoom-count num" aria-hidden="true">
              <bdi>{t('photo-count', { index: at + 1, total: count })}</bdi>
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
        <p className="sr-only" role="status">
          {!open
            ? null
            : told === zoom.scale
              ? t('zoom-level', { percent })
              : count > 1
                ? t('photo-of', { index: at + 1, total: count })
                : null}
        </p>
        <div className={zoomed ? 'gzoom-scale on' : 'gzoom-scale'}>
          <button
            ref={more}
            type="button"
            aria-label={t('zoom-in')}
            aria-disabled={zoom.atMax ? true : undefined}
            onClick={() => stepZoom(1)}
          >
            <Icon name="plus" />
          </button>
          <span className="num" aria-hidden="true">
            <bdi>{t('zoom-percent', { percent })}</bdi>
          </span>
          <button
            ref={less}
            type="button"
            className="gzoom-less"
            aria-label={t('zoom-out')}
            aria-disabled={zoomed ? undefined : true}
            onClick={() => stepZoom(-1)}
          >
            <Icon name="minus" />
          </button>
        </div>
        {/* A help for the eye and the mouse; keys and buttons do the same. */}
        {photo !== undefined && open && zoomed ? (
          <div
            className="gzoom-map"
            dir="ltr"
            aria-hidden="true"
            // The focus stays where it was, so the zoom keys go on working.
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              const rect = event.currentTarget.querySelector('div')!.getBoundingClientRect();
              zoom.centre(
                (event.clientX - rect.left) / rect.width,
                (event.clientY - rect.top) / rect.height,
              );
            }}
          >
            <div>
              <PhotoImage
                src={photo.src}
                set={photo.set}
                sizes={sizes}
                alt=""
                decoding="async"
                draggable={false}
              />
              <span ref={map} />
            </div>
          </div>
        ) : null}
        {hint && !zoomed ? (
          <p className="gzoom-hint" aria-hidden="true">
            {t('zoom-hint')}
          </p>
        ) : null}
        <div className="gzoom-foot" ref={foot} inert={bars}>
          {count > 1 && open ? (
            <div className="gzoom-ths" role="group" aria-label={t('photos')} ref={thumbs}>
              {photos.map((shot, i) => (
                <button
                  key={shot.src}
                  type="button"
                  aria-label={t('photo', { index: i + 1 })}
                  aria-current={i === at ? 'true' : undefined}
                  onClick={() => show(i)}
                  onFocus={(event) =>
                    event.currentTarget.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
                  }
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
  from,
  onFail,
  onSize,
}: {
  readonly frame: React.RefObject<HTMLDivElement | null>;
  readonly photo: LightboxPhoto;
  readonly sizes: string;
  readonly alt: string;
  /** The side it slides in from after a swipe. */
  readonly from: 'left' | 'right' | null;
  readonly onFail: ((src: string) => void) | undefined;
  /** A file arrived. */
  readonly onSize: () => void;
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
    onSize();
  };
  const style: CSSProperties & Record<'--ar', number> = { '--ar': ratio ?? 1 };
  return (
    <div
      ref={frame}
      className={from === null ? 'gzoom-photo' : `gzoom-photo from-${from}`}
      style={style}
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

/** The zoom keys, while the photo or a zoom button has the focus: a direction, 0 for fitted. */
const ZOOM_KEYS: Readonly<Record<string, 1 | -1 | 0 | undefined>> = {
  '+': 1,
  '=': 1,
  '-': -1,
  '0': 0,
};

/** Zoomed in, an arrow shows a tenth more of that side, in every language. */
const PAN_KEYS: Readonly<Record<string, readonly [number, number] | undefined>> = {
  ArrowLeft: [-0.1, 0],
  ArrowRight: [0.1, 0],
  ArrowUp: [0, -0.1],
  ArrowDown: [0, 0.1],
};

/** Whether a media query matches, kept up to date; false on the server. */
function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}

/** "Pinch or double-tap to zoom", for a few seconds, the first time on a touch screen. */
function useHint(open: boolean): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!open || hinted || typeof window.matchMedia !== 'function') return;
    if (!window.matchMedia('(pointer: coarse)').matches) return;
    hinted = true;
    setShown(true);
    const timer = setTimeout(() => setShown(false), HINT_MS);
    return () => {
      clearTimeout(timer);
      setShown(false);
    };
  }, [open]);
  return shown;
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
