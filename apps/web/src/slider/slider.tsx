'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useId, type ReactNode } from 'react';
import { Picture } from '../storefront/picture.tsx';
import type { HeroSlide, SlideSet } from '../storefront/types.ts';
import { useCarousel } from './use-carousel.ts';

// The buyer site's slider (storefront slider PR 2): plain text over an optional image, one internal
// link that makes the whole slide clickable. Server-rendered: every slide is in the page and the
// track scrolls sideways (CSS scroll-snap), so it works without JavaScript. With JavaScript it adds
// the controls, `inert` on the slides out of view, and, where the position allows, autoplay, built
// to the WAI-ARIA Authoring Practices carousel: a pause button first in the tab order, rotation
// stops while the pointer or focus is inside, on touch and while the tab is hidden, and never
// restarts after the buyer pauses it; reduced motion means no autoplay and no smooth scrolling.
// One slide draws no controls; no slides draw nothing.

/** How long a slide stays while autoplaying (milliseconds); never under 6 seconds. */
export const AUTOPLAY_MS = 7000;

export function Chevron({ next }: { readonly next: boolean }) {
  return (
    <svg
      className="slider-arrow"
      viewBox="0 0 24 24"
      width="20"
      height="20"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d={next ? 'm9 5 7 7-7 7' : 'm15 5-7 7 7 7'}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function PauseIcon({ playing }: { readonly playing: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path
        d={playing ? 'M8 5v14M16 5v14' : 'm8 5 11 7-11 7z'}
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SlideView({
  slide,
  index,
  count,
  inert,
  id,
  panel,
}: {
  readonly slide: HeroSlide;
  readonly index: number;
  readonly count: number;
  readonly inert: boolean;
  readonly id: string;
  /** With the picker present each slide is the panel of its tab; without it, a plain group. */
  readonly panel: boolean;
}) {
  const t = useTranslations('slider');
  const uid = useId();
  const titleId = `${uid}t`;
  const tagId = `${uid}s`;
  const bodyId = `${uid}b`;
  const art = slide.image?.src.startsWith('/placeholders/') === true;
  const inside: ReactNode = (
    <>
      {slide.image === undefined ? null : (
        <Picture
          set={slide.image.set}
          className={art ? 'slide-img art' : 'slide-img'}
          src={slide.image.src}
          alt={slide.image.alt}
          loading={index === 0 ? 'eager' : 'lazy'}
          fetchPriority={index === 0 ? 'high' : 'auto'}
          decoding="async"
          draggable={false}
        />
      )}
      <span className="slide-text">
        {slide.sponsored ? (
          <span id={tagId} className="slide-tag">
            {t('sponsored')}
          </span>
        ) : null}
        <h2 id={titleId} dir="auto">
          {slide.title}
        </h2>
        {slide.body === undefined ? null : (
          <p id={bodyId} dir="auto">
            {slide.body}
          </p>
        )}
        {slide.ctaLabel === undefined || slide.href === undefined ? null : (
          <span className="slide-cta" dir="auto">
            {slide.ctaLabel}
          </span>
        )}
      </span>
    </>
  );
  return (
    <div
      id={id}
      className="slide"
      data-tone={slide.tone}
      data-placement={slide.placement}
      {...(count > 1
        ? {
            role: panel ? 'tabpanel' : 'group',
            'aria-roledescription': 'slide',
            'aria-label': t('slide-of', { n: index + 1, total: count }),
          }
        : {})}
      inert={inert}
    >
      {slide.href === undefined ? (
        <div className="slide-inner">{inside}</div>
      ) : (
        <Link
          className="slide-inner"
          href={slide.href}
          aria-labelledby={slide.sponsored ? `${tagId} ${titleId}` : titleId}
          aria-describedby={slide.body === undefined ? undefined : bodyId}
        >
          {inside}
        </Link>
      )}
    </div>
  );
}

function Carousel({ set, label }: { readonly set: SlideSet; readonly label: string }) {
  const t = useTranslations('slider');
  const { slides } = set;
  const count = slides.length;
  const base = useId();
  const carousel = useCarousel({
    count,
    autoplay: set.autoplay ? 'everywhere' : 'off',
    interval: AUTOPLAY_MS,
  });
  const { ready, current, autoplay, paused, running, turnTo } = carousel;

  const slideId = (i: number) => `${base}-slide-${i}`;

  return (
    <section
      className="slider"
      data-position={set.position}
      data-count={count}
      data-ready={ready ? '' : undefined}
      aria-roledescription="carousel"
      aria-label={label}
      {...carousel.rootProps}
    >
      <div className="slider-controls">
        {ready ? (
          <>
            {autoplay ? (
              <button
                type="button"
                className="slider-btn"
                aria-label={paused ? t('play') : t('pause')}
                onClick={carousel.togglePaused}
              >
                <PauseIcon playing={!paused} />
              </button>
            ) : null}
            <button
              type="button"
              className="slider-btn"
              aria-label={t('previous')}
              onClick={() => turnTo(current - 1)}
            >
              <Chevron next={false} />
            </button>
            <button
              type="button"
              className="slider-btn"
              aria-label={t('next')}
              onClick={() => turnTo(current + 1)}
            >
              <Chevron next />
            </button>
            <div
              ref={carousel.dotsRef}
              className="slider-dots"
              role="tablist"
              aria-label={t('choose')}
              onKeyDown={carousel.onDotKey}
            >
              {slides.map((slide, i) => (
                <button
                  key={slide.id}
                  type="button"
                  className="slider-dot"
                  role="tab"
                  tabIndex={i === current ? 0 : -1}
                  aria-label={t('go-to', { n: i + 1, total: count })}
                  aria-selected={i === current}
                  aria-controls={slideId(i)}
                  onClick={() => turnTo(i)}
                >
                  <span aria-hidden="true" />
                </button>
              ))}
            </div>
          </>
        ) : null}
      </div>
      <div
        ref={carousel.trackRef}
        className="slider-track"
        aria-live={running ? 'off' : 'polite'}
        {...carousel.trackProps}
      >
        {slides.map((slide, i) => (
          <SlideView
            key={slide.id}
            slide={slide}
            index={i}
            count={count}
            inert={ready && i !== current}
            id={slideId(i)}
            panel={ready}
          />
        ))}
      </div>
    </section>
  );
}

/**
 * The slider of one position. `label` names the region (the caller's wording in the buyer's
 * language); the slides' texts are the content's own.
 */
export function Slider({ set, label }: { readonly set: SlideSet; readonly label: string }) {
  if (set.slides.length === 0) return null;
  if (set.slides.length === 1) {
    return (
      <section className="slider" data-position={set.position} data-count="1" aria-label={label}>
        <div className="slider-track">
          <SlideView
            slide={set.slides[0]!}
            index={0}
            count={1}
            inert={false}
            id="slide-0"
            panel={false}
          />
        </div>
      </section>
    );
  }
  return <Carousel set={set} label={label} />;
}
