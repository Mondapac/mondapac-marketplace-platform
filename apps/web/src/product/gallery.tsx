'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CertificationSeal } from '../certification/certification-seal.tsx';
import { checkLoaded } from '../icons/check-loaded.ts';
import { CategoryArt } from '../icons/category-icon.tsx';
import { under } from '../shell/breakpoints.ts';
import { Icon } from '../icons/icon.tsx';
import { PhotoImage } from '../storefront/photo-image.tsx';
import type { PhotoSet, ZoomPhoto } from '../storefront/photos.ts';
import { PhotoZoom } from './photo-zoom.tsx';
import type { CertificationBadge } from '../storefront/types.ts';

/** The photo's width: the page's one column on a phone, the column beside the buy box from 1000px. */
export const GALLERY_SIZES = '(min-width: 1000px) calc(100vw - 420px), 100vw';

/**
 * The large photo with its thumbnails, the certification seal (the structured badge, never a
 * free tag) and the special price badge. A product without photos shows its category art.
 * The photos sit in a row that snaps (swipe on a phone); a "1/5" count, announced politely, tells
 * where the buyer is. The thumbnails scroll the row, and the row's position picks the thumbnail.
 * With zoom photos, Enlarge photo (or a click on the photo) opens the lightbox (./photo-zoom.tsx).
 */
export function Gallery({
  name,
  category,
  photos,
  thumbs,
  sets,
  zooms,
  certifications,
  special,
  seller,
  buy,
}: {
  readonly name: string;
  readonly category: string;
  readonly photos: readonly string[];
  /** Small versions of the photos for the strip, same order; the photos themselves when absent. */
  readonly thumbs?: readonly string[] | undefined;
  /** `srcset` and size of each photo, same order; photos without one keep a plain `src`. */
  readonly sets?: readonly PhotoSet[] | undefined;
  /** The enlarged view of each photo, same order; no Enlarge photo without them. */
  readonly zooms?: readonly ZoomPhoto[] | undefined;
  readonly certifications: readonly CertificationBadge[];
  readonly special: boolean;
  /** Who sells it and the price with Add to cart, for the lightbox. */
  readonly seller?: ReactNode;
  readonly buy?: ReactNode;
}) {
  const t = useTranslations('product');
  const [index, setIndex] = useState(0);
  // A photo the browser cannot load (taken down since, or the image origin is down) is left out;
  // with none left the category art shows, as for a product without photos.
  const [failed, setFailed] = useState<readonly string[]>([]);
  const shots = photos.flatMap((src, i) =>
    failed.includes(src)
      ? []
      : [{ src, thumb: thumbs?.[i] ?? src, set: sets?.[i], zoom: zooms?.[i] }],
  );
  const current = Math.min(index, Math.max(0, shots.length - 1));
  // The enlarged view needs a zoom photo for every photo shown, so its count matches the row's.
  const zoomable = shots.flatMap(({ zoom, ...shot }) =>
    zoom === undefined ? [] : [{ ...shot, zoom }],
  );
  const canZoom = shots.length > 0 && zoomable.length === shots.length;
  const [zoomAt, setZoomAt] = useState<number | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const track = useRef<HTMLDivElement>(null);
  // Set while a thumbnail scrolls the row, so the scroll it causes does not pick another photo.
  const aiming = useRef<number | null>(null);
  useEffect(() => {
    const element = track.current;
    if (!element || shots.length < 2) return;
    const onScroll = () => {
      const width = element.clientWidth;
      if (width === 0) return;
      const at = Math.min(shots.length - 1, Math.round(Math.abs(element.scrollLeft) / width));
      if (aiming.current !== null) {
        if (at !== aiming.current) return;
        aiming.current = null;
      }
      setIndex(at);
    };
    element.addEventListener('scroll', onScroll, { passive: true });
    return () => element.removeEventListener('scroll', onScroll);
  }, [shots.length]);
  const show = (i: number, jump = false) => {
    setIndex(i);
    const element = track.current;
    if (!element || typeof element.scrollTo !== 'function') return;
    aiming.current = i;
    const sign = getComputedStyle(element).direction === 'rtl' ? -1 : 1;
    const reduce =
      jump ||
      (typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    element.scrollTo({
      left: sign * i * element.clientWidth,
      behavior: reduce ? 'auto' : 'smooth',
    });
  };
  // Only a phone swipes the row, so only a phone needs it in the tab order.
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(under('tablet'));
    const update = () => setPhone(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const fail = (src: string) => setFailed((list) => (list.includes(src) ? list : [...list, src]));
  return (
    <div className="gal">
      <div
        className={
          photos.length === 0 ? 'gmain nophoto' : shots.length === 0 ? 'gmain broken' : 'gmain'
        }
      >
        {shots.length > 0 ? (
          <div
            className="gtrack"
            ref={track}
            role="group"
            aria-label={t('photo-gallery')}
            tabIndex={phone ? 0 : undefined}
          >
            {shots.map((shot, i) => (
              // A photo is the API's public photo route (a plain image, not a server-resized one).
              <div
                key={shot.src}
                className={canZoom ? 'gslide zoomable' : 'gslide'}
                // A click (or a tap, not a swipe) on the photo opens the enlarged view; the
                // Enlarge photo button is the keyboard's and screen reader's way in.
                onClick={canZoom ? () => setZoomAt(i) : undefined}
              >
                <PhotoImage
                  src={shot.src}
                  set={shot.set}
                  sizes={GALLERY_SIZES}
                  alt={i === 0 ? name : t('photo-alt', { name, index: i + 1 })}
                  width={shot.set?.width ?? 800}
                  height={shot.set?.height ?? 800}
                  decoding="async"
                  loading={i === 0 ? undefined : 'lazy'}
                  fetchPriority={i === 0 ? 'high' : 'auto'}
                  imgRef={(el) => checkLoaded(el, () => fail(shot.src))}
                  onError={() => fail(shot.src)}
                />
              </div>
            ))}
          </div>
        ) : (
          <CategoryArt code={category} />
        )}
        {certifications.map((badge) => (
          <CertificationSeal key={badge.type} badge={badge} />
        ))}
        {special ? <span className="badge">{t('special-price')}</span> : null}
        {canZoom ? (
          <button
            ref={opener}
            type="button"
            className="gzoom-open"
            aria-label={t('zoom-open')}
            aria-haspopup="dialog"
            onClick={() => setZoomAt(current)}
          >
            <Icon name="search" />
          </button>
        ) : null}
        {shots.length > 1 ? (
          <p className="gcount num" aria-live="polite" aria-atomic="true">
            <span aria-hidden="true">
              {t('photo-count', { index: current + 1, total: shots.length })}
            </span>
            <span className="sr-only">
              {t('photo-of', { index: current + 1, total: shots.length })}
            </span>
          </p>
        ) : null}
      </div>
      {shots.length > 1 ? (
        <div className="gth" role="group" aria-label={t('photos')}>
          {shots.map((shot, i) => (
            <button
              key={shot.src}
              type="button"
              aria-label={t('photo', { index: i + 1 })}
              aria-current={i === current ? 'true' : undefined}
              onClick={() => show(i)}
            >
              <img
                src={shot.thumb}
                alt=""
                width={64}
                height={64}
                ref={(el) => checkLoaded(el, () => fail(shot.src))}
                loading="lazy"
                decoding="async"
                onError={() => fail(shot.src)}
              />
            </button>
          ))}
        </div>
      ) : null}
      {canZoom || zoomAt !== null ? (
        <PhotoZoom
          name={name}
          photos={zoomable}
          start={zoomAt}
          sizes={GALLERY_SIZES}
          seller={seller}
          buy={buy}
          onFail={fail}
          onClose={(at, followed) => {
            setZoomAt(null);
            // The page stays on the photo the buyer was looking at. A press on the photo left the
            // focus nowhere, so it goes to the button that opens the view (a link takes it along).
            if (at !== current) show(at, true);
            if (!followed) opener.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}
    </div>
  );
}
