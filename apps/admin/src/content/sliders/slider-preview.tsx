'use client';

import { Badge, Icon, IconButton, SegmentedControl, TextField, useWidth } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { localToInstant } from '../slides/zone-time.ts';
import { DEVICES, SlideFrame, type Device } from './slide-frame.tsx';
import { shownAt } from './slider-document.ts';
import { slideName, type SliderTools } from './slider-tools.ts';
import type { Slide, SliderDocument } from './slider-types.ts';

const WIDTH: Readonly<Record<Device, string>> = {
  phone: 'max-w-[375px]',
  tablet: 'max-w-[768px]',
  desktop: '',
};
/** The width a slide is drawn at; a narrower screen shows the same drawing smaller, never cut. */
const DRAWN: Readonly<Record<Device, number>> = { phone: 300, tablet: 640, desktop: 880 };
/** A desktop has room for one line of titles; a phone counts instead. */
const TITLES_MAX = 5;

/**
 * The slider as buyers would get it: the draft on this screen, at the size and the moment the admin
 * chooses. The chosen slide is shown also when buyers would not get it then, and says so.
 */
export function SliderPreview({
  document,
  current,
  tools,
  isOn,
  onCurrent,
}: {
  readonly document: SliderDocument;
  readonly current: string | null;
  readonly tools: SliderTools;
  readonly isOn: (id: string) => boolean;
  readonly onCurrent: (id: string) => void;
}) {
  const t = useTranslations('content.sliders.preview');
  const names = useTranslations('content.sliders');
  const [device, setDevice] = useState<Device>('desktop');
  const [moment, setMoment] = useState('');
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
    if (next !== undefined) onCurrent(next.id);
  };
  const nameOf = (entry: Slide) =>
    slideName(
      entry,
      document.slides.findIndex(({ id }) => id === entry.id),
      names,
    );
  const { indicator, height } = document.display;

  return (
    <section
      aria-label={t('title')}
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-line bg-surface p-4"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SegmentedControl
          label={t('device')}
          value={device}
          options={DEVICES.map((value) => ({ value, label: t(`size.${value}`) }))}
          onChange={(next) => setDevice(next as Device)}
        />
        <div className="w-full sm:w-60">
          <TextField
            label={t('at')}
            type="datetime-local"
            value={moment}
            help={moment === '' ? t('now') : undefined}
            onChange={(event) => setMoment(event.target.value)}
          />
        </div>
      </div>
      <div
        ref={boxRef}
        data-testid="slider-preview"
        className={`mx-auto w-full min-w-0 ${WIDTH[device]}`}
      >
        {slide === undefined ? (
          <p className="m-0 rounded-lg border border-dashed border-line px-4 py-10 text-center text-sm text-fg-muted">
            {document.slides.length === 0 ? t('no-slides') : t('nothing')}
          </p>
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
          ) : indicator === 'dots' ? (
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
          {document.display.autoplay === 'off' ||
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
      <p className="m-0 text-center text-sm text-fg-muted">{t('note')}</p>
      {document.slides.some((slide) => slide.when.kind === 'offer') ? (
        <p className="m-0 text-center text-sm text-fg-muted">{t('offer-note')}</p>
      ) : null}
    </section>
  );
}
