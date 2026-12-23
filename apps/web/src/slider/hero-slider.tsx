'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { PhoneFirstPicture } from '../home/promo-picture.tsx';
import type { SliderSlide, SliderView } from '../storefront/types.ts';
import { SlideOffer } from './slide-offer.tsx';
import { Chevron, PauseIcon } from './slider.tsx';
import { SliderHeading } from './slider-heading.tsx';
import { useCarousel } from './use-carousel.ts';
import { useSlideStats } from './use-slide-stats.ts';

// The Hero view of a slider module (slider design v5, PR 1.2): one slide at a time, its text beside
// the picture, over it, or in it. Server-rendered and swipeable without JavaScript, like the slider
// of the slide library (./slider.tsx), whose movement it shares (./use-carousel.ts). The arrows sit
// at the two edges of the picture; under it are only the indicator and the pause button. The
// buyer's first turn of the slides ends autoplay for good.
//
// The Peek view (PR 2.1) is the same slide, a little narrower, with the edge of the next one in
// view: that edge is its indicator, so it has no dots, no counter and never moves by itself. Its
// title and See all sit above it (./slider-heading.tsx), and its slides' headlines are h3 under
// that title. Every slide stays reachable: the next one is partly in view, so it is not inert.

/**
 * The point that stays in view when the frame cuts the picture (PR 2.2), as custom properties the
 * stylesheet reads: `--fx`/`--fy` for the main picture, `--pfx`/`--pfy` for the phone one. The
 * phone takes the main point when it has no picture of its own.
 */
export function focusStyle(slide: SliderSlide): CSSProperties | undefined {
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
  level = 2,
}: {
  readonly slide: SliderSlide;
  /** "2 of 5"; absent for a lone slide. */
  readonly position?: string;
  readonly inert: boolean;
  /** The first picture of the page: fetched at once. Every other one waits until it is needed. */
  readonly first: boolean;
  readonly id: string;
  readonly panel: boolean;
  /** The headline's level: 3 under the title of a Peek slider. */
  readonly level?: 2 | 3;
}) {
  const t = useTranslations('slider');
  const uid = useId();
  const Headline = level === 3 ? 'h3' : 'h2';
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
          <Headline id={`${uid}t`} dir="auto">
            {only ? picture?.alt : slide.headline}
          </Headline>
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
      data-slide-id={slide.id}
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
  track: counted = false,
}: {
  readonly slider: SliderView;
  /** The slider opens the page. */
  readonly first?: boolean;
  /** Count the slides seen and clicked (a public page; never a preview). */
  readonly track?: boolean;
}) {
  const t = useTranslations('slider');
  const { slides, indicator } = slider;
  const peek = slider.view === 'peek';
  const count = slides.length;
  const base = useId();
  const carousel = useCarousel({
    count,
    autoplay: peek ? 'off' : slider.autoplay,
    interval: slider.seconds * 1000,
    endOnUse: true,
  });
  const { ready, current, autoplay, paused, running, turnTo } = carousel;
  useSlideStats(slider.id, carousel.trackRef, counted);
  const slideId = (i: number) => `${base}-slide-${i}`;
  const titleId = `${base}-title`;
  const many = count > 1;
  const arrows = (
    <>
      <button
        type="button"
        className="sld-arrow sld-prev"
        aria-label={t('previous')}
        // At an end a Peek arrow stays where it is, so keyboard focus is never lost (Reza, 2.1).
        {...(peek ? { 'aria-disabled': current === 0 } : {})}
        onClick={() => {
          if (!peek || current > 0) turnTo(current - 1);
        }}
      >
        <Chevron next={false} />
      </button>
      <button
        type="button"
        className="sld-arrow sld-next"
        aria-label={t('next')}
        {...(peek ? { 'aria-disabled': current === count - 1 } : {})}
        onClick={() => {
          if (!peek || current < count - 1) turnTo(current + 1);
        }}
      >
        <Chevron next />
      </button>
    </>
  );
  const indicatorRow =
    indicator === 'counter' ? (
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
            aria-label={indicator === 'titles' ? undefined : t('go-to', { n: i + 1, total: count })}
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
    );
  const track = (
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
          inert={many && ready && !peek && i !== current}
          first={first && i === 0}
          id={slideId(i)}
          panel={ready && !peek && indicator !== 'counter'}
          level={peek && slider.heading?.title !== undefined ? 3 : 2}
        />
      ))}
    </div>
  );
  if (peek) {
    const named = slider.heading?.title !== undefined;
    return (
      <section
        className="slrow"
        data-view="peek"
        {...(named ? { 'aria-labelledby': titleId } : { 'aria-label': nameOf(slides[0]!) })}
        {...(many ? { 'aria-roledescription': 'carousel' } : {})}
      >
        <SliderHeading heading={slider.heading} titleId={titleId} />
        <div
          className="sld"
          data-view="peek"
          data-height={slider.height}
          {...(many ? carousel.rootProps : {})}
        >
          {many && ready ? <div className="sld-controls">{arrows}</div> : null}
          {track}
        </div>
      </section>
    );
  }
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
              {arrows}
              {indicatorRow}
            </>
          ) : null}
        </div>
      ) : null}
      {track}
    </section>
  );
}
