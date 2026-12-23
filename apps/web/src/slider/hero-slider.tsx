'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { PhoneFirstPicture } from '../home/promo-picture.tsx';
import type { SliderSlide, SliderView } from '../storefront/types.ts';
import { SlideOffer } from './slide-offer.tsx';
import { Chevron, PauseIcon } from './slider.tsx';
import { useCarousel } from './use-carousel.ts';

// The Hero view of a slider module (slider design v5, PR 1.2): one slide at a time, its text beside
// the picture, over it, or in it. Server-rendered and swipeable without JavaScript, like the slider
// of the slide library (./slider.tsx), whose movement it shares (./use-carousel.ts). The arrows sit
// at the two edges of the picture; under it are only the indicator and the pause button. The
// buyer's first turn of the slides ends autoplay for good.

/**
 * The point that stays in view when the frame cuts the picture (PR 2.2), as custom properties the
 * stylesheet reads: `--fx`/`--fy` for the main picture, `--pfx`/`--pfy` for the phone one. The
 * phone takes the main point when it has no picture of its own.
 */
function focusStyle(slide: SliderSlide): CSSProperties | undefined {
  const { focus, phoneFocus } = slide;
  if (focus === undefined && phoneFocus === undefined) return undefined;
  return {
    ...(focus === undefined ? {} : { '--fx': `${focus.x}%`, '--fy': `${focus.y}%` }),
    ...(phoneFocus === undefined
      ? {}
      : { '--pfx': `${phoneFocus.x}%`, '--pfy': `${phoneFocus.y}%` }),
  } as CSSProperties;
}

/** What a slide is called where its words cannot be shown: its headline, else its picture's text. */
const nameOf = (slide: SliderSlide): string => slide.headline ?? slide.picture?.alt ?? '';

function SlideView({
  slide,
  position,
  inert,
  first,
  id,
  panel,
}: {
  readonly slide: SliderSlide;
  /** "2 of 5"; absent for a lone slide. */
  readonly position?: string;
  readonly inert: boolean;
  /** The first picture of the page: fetched at once. Every other one waits until it is needed. */
  readonly first: boolean;
  readonly id: string;
  readonly panel: boolean;
}) {
  const t = useTranslations('slider');
  const uid = useId();
  const [failed, setFailed] = useState(false);
  const img = useRef<HTMLImageElement>(null);
  // A picture that failed before the script ran has fired its error already.
  useEffect(() => {
    if (img.current?.complete === true && img.current.naturalWidth === 0) setFailed(true);
  }, []);
  const { picture } = slide;
  const drawn = picture !== undefined && !failed;
  const only = slide.style === 'picture-only';
  const tag = slide.sponsored ? <span className="sld-tag">{t('sponsored')}</span> : null;
  const inside: ReactNode = (
    <>
      {drawn ? (
        <span className="sld-pic" style={focusStyle(slide)}>
          <PhoneFirstPicture
            picture={picture}
            imgRef={img}
            loading={first ? 'eager' : 'lazy'}
            fetchPriority={first ? 'high' : 'auto'}
            decoding="async"
            draggable={false}
            onError={() => setFailed(true)}
          />
        </span>
      ) : null}
      {only && drawn ? (
        tag
      ) : (
        <span className="sld-text">
          {tag}
          {slide.label === undefined ? null : (
            <span className="sld-label" dir="auto">
              {slide.label}
            </span>
          )}
          <h2 id={`${uid}t`} dir="auto">
            {only ? picture?.alt : slide.headline}
          </h2>
          {slide.text === undefined ? null : (
            <p id={`${uid}b`} dir="auto">
              {slide.text}
            </p>
          )}
          {slide.offer === undefined ? null : <SlideOffer line={slide.offer} />}
          {slide.buttonLabel === undefined ? null : (
            <span className="sld-cta" dir="auto">
              {slide.buttonLabel}
            </span>
          )}
        </span>
      )}
    </>
  );
  return (
    <div
      id={id}
      className="sld-slide"
      data-style={drawn ? slide.style : 'text'}
      data-side={slide.textSide}
      data-background={slide.background}
      {...(position === undefined
        ? {}
        : {
            role: panel ? 'tabpanel' : 'group',
            'aria-roledescription': 'slide',
            'aria-label': position,
          })}
      inert={inert}
    >
      {slide.href === undefined ? (
        <div className="sld-inner">{inside}</div>
      ) : (
        <Link
          className="sld-inner"
          href={slide.href}
          // The headline names the link; the picture of a picture-only slide does it by its text.
          {...(only && drawn ? {} : { 'aria-labelledby': `${uid}t` })}
          {...(slide.text === undefined ? {} : { 'aria-describedby': `${uid}b` })}
        >
          {inside}
        </Link>
      )}
    </div>
  );
}

export function HeroSlider({
  slider,
  first = false,
}: {
  readonly slider: SliderView;
  /** The slider opens the page. */
  readonly first?: boolean;
}) {
  const t = useTranslations('slider');
  const { slides, indicator } = slider;
  const count = slides.length;
  const base = useId();
  const carousel = useCarousel({
    count,
    autoplay: slider.autoplay,
    interval: slider.seconds * 1000,
    endOnUse: true,
  });
  const { ready, current, autoplay, paused, running, turnTo } = carousel;
  const slideId = (i: number) => `${base}-slide-${i}`;
  const many = count > 1;
  return (
    <section
      className="sld"
      data-height={slider.height}
      data-indicator={indicator}
      {...(many ? { 'aria-roledescription': 'carousel' } : {})}
      aria-label={nameOf(slides[0]!)}
      {...(many ? carousel.rootProps : {})}
    >
      {many ? (
        <div className="sld-controls">
          {ready ? (
            <>
              {autoplay ? (
                <button
                  type="button"
                  className="sld-pause"
                  aria-label={paused ? t('play') : t('pause')}
                  onClick={carousel.togglePaused}
                >
                  <PauseIcon playing={!paused} />
                </button>
              ) : null}
              <button
                type="button"
                className="sld-arrow sld-prev"
                aria-label={t('previous')}
                onClick={() => turnTo(current - 1)}
              >
                <Chevron next={false} />
              </button>
              <button
                type="button"
                className="sld-arrow sld-next"
                aria-label={t('next')}
                onClick={() => turnTo(current + 1)}
              >
                <Chevron next />
              </button>
              {indicator === 'counter' ? (
                <span className="sld-count">{t('slide-of', { n: current + 1, total: count })}</span>
              ) : (
                <div
                  ref={carousel.dotsRef}
                  className="sld-tabs"
                  role="tablist"
                  aria-label={t('choose')}
                  onKeyDown={carousel.onDotKey}
                >
                  {slides.map((slide, i) => (
                    <button
                      key={slide.id}
                      type="button"
                      className="sld-tab"
                      role="tab"
                      tabIndex={i === current ? 0 : -1}
                      aria-label={
                        indicator === 'titles' ? undefined : t('go-to', { n: i + 1, total: count })
                      }
                      aria-selected={i === current}
                      aria-controls={slideId(i)}
                      onClick={() => turnTo(i)}
                    >
                      {indicator === 'titles' ? (
                        <span dir="auto">{nameOf(slide)}</span>
                      ) : (
                        <i aria-hidden="true" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : null}
        </div>
      ) : null}
      <div
        ref={carousel.trackRef}
        className="sld-track"
        {...(many ? { 'aria-live': running ? 'off' : 'polite', ...carousel.trackProps } : {})}
      >
        {slides.map((slide, i) => (
          <SlideView
            key={slide.id}
            slide={slide}
            {...(many ? { position: t('slide-of', { n: i + 1, total: count }) } : {})}
            inert={many && ready && i !== current}
            first={first && i === 0}
            id={slideId(i)}
            panel={ready && indicator !== 'counter'}
          />
        ))}
      </div>
    </section>
  );
}
