'use client';

import { Card, RadioGroup, SegmentedControl, Select } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { slideName, type SliderTools } from './slider-tools.ts';
import {
  AUTOPLAY,
  HEIGHTS,
  INDICATORS,
  type SliderDisplay,
  type SliderDocument,
} from './slider-types.ts';

/** How the whole slider looks and moves, and which slide stands in when no other is shown. */
export function DisplayForm({
  document,
  tools,
  onChange,
}: {
  readonly document: SliderDocument;
  readonly tools: SliderTools;
  readonly onChange: (next: SliderDocument) => void;
}) {
  const t = useTranslations('content.sliders');
  const { display } = document;
  const { limits, disabled } = tools;
  const set = (patch: Partial<SliderDisplay>) =>
    onChange({ ...document, display: { ...display, ...patch } });
  const choice = <T extends string>(
    label: string,
    value: T,
    options: readonly { readonly value: T; readonly label: string }[],
    apply: (value: T) => void,
  ) => (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-sm font-medium text-fg">{label}</span>
      <SegmentedControl
        label={label}
        value={value}
        disabled={disabled}
        className="w-full max-w-md [&>*]:flex-1 [&>*]:px-1.5"
        options={options}
        onChange={(next) => apply(next as T)}
      />
    </div>
  );
  const seconds = Array.from(
    { length: limits.maxSeconds - limits.minSeconds + 1 },
    (_, n) => limits.minSeconds + n,
  );
  return (
    <Card title={t('display.title')}>
      <div className="flex min-w-0 flex-col gap-5">
        <p className="m-0 text-sm text-fg">
          <span className="font-medium">{t('display.view')}: </span>
          {t(`view.${document.view}`)}
          <span className="block text-fg-muted">{t('display.view-help')}</span>
        </p>
        {choice(
          t('display.height'),
          display.height,
          HEIGHTS.map((value) => ({ value, label: t(`height.${value}`) })),
          (height) => set({ height }),
        )}
        {choice(
          t('display.indicator'),
          display.indicator,
          INDICATORS.map((value) => ({ value, label: t(`indicator.${value}`) })),
          (indicator) => set({ indicator }),
        )}
        <RadioGroup
          legend={t('display.autoplay')}
          name="slider-autoplay"
          value={display.autoplay}
          disabled={disabled}
          options={AUTOPLAY.map((value) => ({
            value,
            label: t(`autoplay.${value}`),
            help: t(`autoplay-help.${value}`),
          }))}
          onChange={(autoplay) => set({ autoplay: autoplay as SliderDisplay['autoplay'] })}
        />
        {display.autoplay === 'off' ? null : (
          <div className="max-w-xs">
            <Select
              label={t('display.seconds')}
              help={t('display.seconds-help')}
              value={String(display.seconds)}
              disabled={disabled}
              options={seconds.map((n) => ({
                value: String(n),
                label: t('display.seconds-option', { n }),
              }))}
              onChange={(event) => set({ seconds: Number(event.target.value) })}
            />
          </div>
        )}
        <div className="max-w-md">
          <Select
            label={t('display.fallback')}
            help={t('display.fallback-help')}
            value={document.fallbackSlideId ?? ''}
            disabled={disabled}
            placeholder={t('display.fallback-none')}
            // A slide that follows an offer never stands in: it waits for its offer.
            options={document.slides.flatMap((slide, index) =>
              slide.when.kind === 'offer' && slide.id !== document.fallbackSlideId
                ? []
                : [{ value: slide.id, label: slideName(slide, index, t) }],
            )}
            onChange={(event) =>
              onChange({ ...document, fallbackSlideId: event.target.value || null })
            }
          />
        </div>
      </div>
    </Card>
  );
}
