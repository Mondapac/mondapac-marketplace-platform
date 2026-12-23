'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { PhoneFirstPicture } from '../home/promo-picture.tsx';
import type { WidePicture } from '../storefront/module-pictures.ts';
import type { SliderSlide, SliderView } from '../storefront/types.ts';
import { useScrollRow } from './scroll-row.ts';
import { focusStyle } from './hero-slider.tsx';
import { Chevron } from './slider.tsx';
import { SliderHeading } from './slider-heading.tsx';
import { SlideOffer } from './slide-offer.tsx';
import { useSlideStats } from './use-slide-stats.ts';

// The Cards view of a slider module (slider design v5, PR 2.1): picture cards side by side under
// the section's title and See all, the last one in view cut on purpose so the row says there is
// more. 2 to 6 cards show on a wide screen, as the slider says; a phone and a narrow column show
// fewer. The row is a plain list that scrolls (./scroll-row.ts), so it works without JavaScript;
// the script adds Previous and Next beside the title while the row holds more than it shows.
// Every card is a link of its own (or a plain card when its slide opens nothing); it never moves
// by itself.

function Card({ slide, level }: { readonly slide: SliderSlide; readonly level: 2 | 3 }) {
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
  const only = slide.style === 'picture-only' && drawn;
  // A card is never the full width of a phone: its wide picture fits every shape.
  const wide: WidePicture | undefined = drawn
    ? {
        src: picture.src,
        alt: picture.alt,
        ...(picture.set === undefined ? {} : { set: picture.set }),
      }
    : undefined;
  const Headline = level === 3 ? 'h3' : 'h2';
  const name = only ? picture.alt : slide.headline;
  const inside = (
    <>
      {/* Every card shape cuts the wide picture: its important point stays in view (2.2). */}
      <span className="scard-pic" style={focusStyle(slide)}>
        {wide === undefined ? null : (
          <PhoneFirstPicture
            picture={wide}
            imgRef={img}
            loading="lazy"
            decoding="async"
            draggable={false}
            onError={() => setFailed(true)}
          />
        )}
        {slide.sponsored ? <span className="sld-tag">{t('sponsored')}</span> : null}
      </span>
      <span className={only ? 'scard-text scard-sr' : 'scard-text'}>
        {only || slide.label === undefined ? null : (
          <span className="sld-label" dir="auto">
            {slide.label}
          </span>
        )}
        <Headline id={`${uid}t`} dir="auto">
          {name}
        </Headline>
        {only || slide.text === undefined ? null : (
          <span className="scard-body" id={`${uid}b`} dir="auto">
            {slide.text}
          </span>
        )}
        {/* The offer line (slider 1.5), written from the offer itself, as on a Hero slide. */}
        {only || slide.offer === undefined ? null : <SlideOffer line={slide.offer} />}
      </span>
    </>
  );
  return (
    <li
      className="scard"
      data-slide-id={slide.id}
      data-background={slide.background}
      data-picture={drawn}
    >
      {slide.href === undefined ? (
        <div className="scard-inner">{inside}</div>
      ) : (
        <Link
          className="scard-inner"
          href={slide.href}
          aria-labelledby={`${uid}t`}
          {...(only || slide.text === undefined ? {} : { 'aria-describedby': `${uid}b` })}
        >
          {inside}
        </Link>
      )}
    </li>
  );
}

export function CardsSlider({
  slider,
  track = false,
}: {
  readonly slider: SliderView;
  /** Count how often each card is seen and clicked (slider PR 4.1): a public page only. */
  readonly track?: boolean;
}) {
  const t = useTranslations('slider');
  const titleId = `${useId()}-title`;
  const row = useScrollRow<HTMLUListElement>();
  useSlideStats(slider.id, row.ref, track);
  const named = slider.heading?.title !== undefined;
  const { edges } = row;
  const arrows =
    edges === null ? undefined : (
      <span className="slrow-arrows">
        <button
          type="button"
          className="slrow-arrow"
          aria-label={t('row-previous')}
          aria-disabled={edges.start}
          onClick={() => !edges.start && row.move(-1)}
        >
          <Chevron next={false} />
        </button>
        <button
          type="button"
          className="slrow-arrow"
          aria-label={t('row-next')}
          aria-disabled={edges.end}
          onClick={() => !edges.end && row.move(1)}
        >
          <Chevron next />
        </button>
      </span>
    );
  return (
    <section
      className="slrow"
      data-view="cards"
      data-shape={slider.cardShape}
      style={{ '--slrow-per': slider.cardsPerView } as CSSProperties}
      {...(named
        ? { 'aria-labelledby': titleId }
        : { 'aria-label': slider.slides[0]!.headline ?? slider.slides[0]!.picture?.alt ?? '' })}
      aria-roledescription="carousel"
    >
      <SliderHeading heading={slider.heading} titleId={titleId}>
        {arrows}
      </SliderHeading>
      <ul ref={row.ref} className="slrow-track" onScroll={row.onScroll}>
        {slider.slides.map((slide) => (
          <Card key={slide.id} slide={slide} level={named ? 3 : 2} />
        ))}
      </ul>
    </section>
  );
}
