'use client';

import {
  Badge,
  Icon,
  IconButton,
  PreviewModal,
  TextField,
  useWidth,
  type PreviewSize,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { localToInstant } from '../slides/zone-time.ts';
import { FramePicture, SlideFrame, type Device } from './slide-frame.tsx';
import { shownAt } from './slider-document.ts';
import { slideName, type SliderTools } from './slider-tools.ts';
import type { Slide, SliderDocument } from './slider-types.ts';

const SIZES: readonly PreviewSize[] = ['desktop', 'tablet', 'mobile'];
const DEVICE: Readonly<Record<PreviewSize, Device>> = {
  desktop: 'desktop',
  tablet: 'tablet',
  mobile: 'phone',
};
/** The width a slide is drawn at; a narrower screen shows the same drawing smaller, never cut. */
const DRAWN: Readonly<Record<Device, number>> = { phone: 300, tablet: 640, desktop: 880 };
/** A desktop has room for one line of titles; a phone counts instead. */
const TITLES_MAX = 5;

/**
 * Preview, in the panel's shared preview window: the slider as buyers would get it, from the draft
 * on this screen (saved or not), at the size and the moment the admin chooses. Mount it to open it.
 */
export function SliderPreview({
  name,
  document,
  first,
  tools,
  isOn,
  onClose,
}: {
  readonly name: string;
  readonly document: SliderDocument;
  /** The slide it opens on (from that slide's panel); null: the first one buyers get. */
  readonly first: string | null;
  readonly tools: SliderTools;
  readonly isOn: (id: string) => boolean;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.sliders.preview');
  const [moment, setMoment] = useState('');
  return (
    <PreviewModal<PreviewSize>
      open
      onClose={onClose}
      title={t('title', { name })}
      unsavedNote={t('note')}
      devices={SIZES}
      labels={{
        desktop: t('size.desktop'),
        tablet: t('size.tablet'),
        mobile: t('size.phone'),
        device: t('device'),
        close: t('close'),
      }}
      toolbar={
        <div className="w-60 max-w-full">
          <TextField
            label={t('at')}
            type="datetime-local"
            value={moment}
            help={moment === '' ? t('now') : undefined}
            onChange={(event) => setMoment(event.target.value)}
          />
        </div>
      }
    >
      {(size) => (
        <PreviewStage
          document={document}
          first={first}
          device={DEVICE[size]}
          moment={moment}
          tools={tools}
          isOn={isOn}
        />
      )}
    </PreviewModal>
  );
}

/**
 * The drawn slider with its previous and next. The chosen slide is shown also when buyers would not
 * get it then, and says so.
 */
function PreviewStage({
  document,
  first,
  device,
  moment,
  tools,
  isOn,
}: {
  readonly document: SliderDocument;
  readonly first: string | null;
  readonly device: Device;
  /** The local time typed in Show as on; empty: now. */
  readonly moment: string;
  readonly tools: SliderTools;
  readonly isOn: (id: string) => boolean;
}) {
  const t = useTranslations('content.sliders.preview');
  const names = useTranslations('content.sliders');
  const [current, setCurrent] = useState(first);
  const [boxRef, boxWidth] = useWidth();
  const zoom = boxWidth === 0 ? 1 : Math.min(1, boxWidth / DRAWN[device]);
  const chosen = localToInstant(moment, tools.zone);
  const at = chosen === null ? Date.now() : Date.parse(chosen);
  // A link nobody could check is hidden on the site too; one just picked is not known yet.
  const shows = (slide: Slide) => {
    const link = tools.facts.linkOf(slide);
    return isOn(slide.id) && (link === null || link === 'live');
  };
  const shown = shownAt(document, at, shows);
  const picked = document.slides.find((slide) => slide.id === current);
  const slide = picked ?? shown[0];
  const position = slide === undefined ? -1 : shown.findIndex(({ id }) => id === slide.id);
  const step = (by: 1 | -1) => {
    const from = position < 0 ? (by === 1 ? -1 : 0) : position;
    const next = shown[(from + by + shown.length) % shown.length];
    if (next !== undefined) setCurrent(next.id);
  };
  const nameOf = (entry: Slide) =>
    slideName(
      entry,
      document.slides.findIndex(({ id }) => id === entry.id),
      names,
    );
  const { indicator, height } = document.display;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div ref={boxRef} data-testid="slider-preview" dir="ltr" className="w-full min-w-0">
        {slide === undefined ? (
          <p className="m-0 rounded-lg border border-dashed border-line px-4 py-10 text-center text-sm text-fg-muted">
            <bdi>{document.slides.length === 0 ? t('no-slides') : t('nothing')}</bdi>
          </p>
        ) : document.view === 'cards' ? (
          <div style={{ zoom }}>
            <CardsRow
              document={document}
              shown={shown}
              slide={slide}
              device={device}
              tools={tools}
            />
          </div>
        ) : document.view === 'peek' ? (
          <div style={{ zoom }}>
            <RowTitle document={document} />
            <div className="flex gap-3 overflow-hidden" data-testid="slider-preview-peek">
              <div className="w-[86%] shrink-0">
                <SlideFrame slide={slide} device={device} height={height} tools={tools} />
              </div>
              {nextOf(shown, slide) === undefined ? null : (
                <div className="w-[86%] shrink-0 opacity-90" aria-hidden="true">
                  <SlideFrame
                    slide={nextOf(shown, slide) as Slide}
                    device={device}
                    height={height}
                    tools={tools}
                  />
                </div>
              )}
            </div>
          </div>
        ) : (
          <div style={{ zoom }}>
            <SlideFrame slide={slide} device={device} height={height} tools={tools} />
          </div>
        )}
      </div>
      {slide === undefined ? null : (
        <div className="flex flex-wrap items-center justify-center gap-2">
          <IconButton
            icon="chevron-left"
            label={t('previous')}
            disabled={shown.length < 2 && position >= 0}
            onClick={() => step(-1)}
          />
          {position < 0 ? (
            <Badge tone="attention">{t('not-shown')}</Badge>
          ) : document.view !== 'hero' ? null : indicator === 'dots' ? (
            <span className="flex gap-1.5" aria-hidden="true">
              {shown.map(({ id }) => (
                <span
                  key={id}
                  className={`h-2 rounded-full ${id === slide.id ? 'w-5 bg-accent' : 'w-2 bg-line-control'}`}
                />
              ))}
            </span>
          ) : indicator === 'titles' && device !== 'phone' && shown.length <= TITLES_MAX ? (
            <span
              className="flex min-w-0 flex-wrap justify-center gap-x-4 gap-y-1"
              aria-hidden="true"
            >
              {shown.map((entry) => (
                <span
                  key={entry.id}
                  className={`max-w-40 truncate text-sm ${
                    entry.id === slide.id ? 'font-semibold text-fg underline' : 'text-fg-muted'
                  }`}
                >
                  {nameOf(entry)}
                </span>
              ))}
            </span>
          ) : null}
          <span className="text-sm text-fg-muted">
            {position < 0
              ? t('count', { count: shown.length })
              : t('position', { n: position + 1, count: shown.length })}
          </span>
          {document.view !== 'hero' ||
          document.display.autoplay === 'off' ||
          (document.display.autoplay === 'desktop' && device !== 'desktop') ||
          shown.length < 2 ? null : (
            <span className="inline-flex items-center gap-1 text-sm text-fg-muted">
              <Icon name="clock" className="size-4" />
              {t('moves', { seconds: document.display.seconds })}
            </span>
          )}
          <IconButton
            icon="chevron-right"
            label={t('next')}
            disabled={shown.length < 2 && position >= 0}
            onClick={() => step(1)}
          />
        </div>
      )}
      {slide?.style === 'beside' && slide.picture === null && document.view !== 'cards' ? (
        <p className="m-0 text-center text-sm text-fg-muted">{t('plain')}</p>
      ) : null}
      {document.slides.some((slide) => slide.when.kind === 'offer') ? (
        <p className="m-0 text-center text-sm text-fg-muted">{t('offer-note')}</p>
      ) : null}
    </div>
  );
}

/** The slide after this one among those shown, for the edge a Peek slider lets buyers see. */
function nextOf(shown: readonly Slide[], slide: Slide): Slide | undefined {
  const at = shown.findIndex(({ id }) => id === slide.id);
  return at < 0 ? shown[0] : shown[at + 1];
}

/** The title and See all link above a Peek or Cards row, as buyers get it. */
function RowTitle({ document }: { readonly document: SliderDocument }) {
  const t = useTranslations('content.sliders.preview');
  const { title, seeAll } = document.display;
  if ((title === null || title.trim() === '') && seeAll === null) return null;
  return (
    <div className="mb-2 flex items-baseline justify-between gap-3">
      <h3 className="m-0 truncate text-lg font-semibold text-fg">{title ?? ''}</h3>
      {seeAll === null ? null : (
        <span className="shrink-0 text-sm font-medium text-accent">{t('see-all')}</span>
      )}
    </div>
  );
}

const SHAPE: Readonly<Record<SliderDocument['display']['cardShape'], string>> = {
  portrait: 'aspect-[4/5] rounded-lg',
  square: 'aspect-square rounded-lg',
  landscape: 'aspect-[4/3] rounded-lg',
  round: 'aspect-square rounded-full',
};

/** A Cards row: the chosen card first, as many side by side as the screen has room for. */
function CardsRow({
  document,
  shown,
  slide,
  device,
  tools,
}: {
  readonly document: SliderDocument;
  readonly shown: readonly Slide[];
  readonly slide: Slide;
  readonly device: Device;
  readonly tools: SliderTools;
}) {
  const t = useTranslations('content.sliders.preview');
  const { cardsPerView, cardShape } = document.display;
  const per =
    device === 'phone'
      ? Math.min(2, cardsPerView)
      : device === 'tablet'
        ? Math.min(3, cardsPerView)
        : cardsPerView;
  const from = Math.max(
    0,
    shown.findIndex(({ id }) => id === slide.id),
  );
  const row = (shown.includes(slide) ? shown.slice(from) : [slide, ...shown]).slice(0, per + 1);
  const width = `calc((100% - ${per} * 0.75rem) / ${per + 0.35})`;
  return (
    <div>
      <RowTitle document={document} />
      <ul
        className="m-0 flex list-none gap-3 overflow-hidden p-0"
        data-testid="slider-preview-cards"
      >
        {row.map((card) => (
          <li key={card.id} className="shrink-0" style={{ width }}>
            <div className={`overflow-hidden border border-line bg-muted ${SHAPE[cardShape]}`}>
              {card.picture === null ? (
                <p className="m-0 flex h-full items-center justify-center p-2 text-center text-xs text-fg-muted">
                  {t('no-picture')}
                </p>
              ) : (
                <FramePicture
                  src={tools.pictureUrl(card.picture.ref)}
                  className="size-full object-cover"
                />
              )}
            </div>
            {card.style === 'picture-only' || (card.headline ?? '').trim() === '' ? null : (
              <p className="m-0 mt-1.5 line-clamp-2 text-sm font-medium text-fg">{card.headline}</p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
