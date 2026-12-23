'use client';

import { Card, RadioGroup, SegmentedControl, Select, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { lengthOf, withView, type SliderErrors } from './slider-document.ts';
import { SlideTargetFields } from './slide-target.tsx';
import { errorText, slideName, type SliderTools } from './slider-tools.ts';
import {
  AUTOPLAY,
  CARD_SHAPES,
  HEIGHTS,
  INDICATORS,
  PEEK_HEIGHTS,
  VIEWS,
  type SlideLinkStatus,
  type SliderDisplay,
  type SliderDocument,
} from './slider-types.ts';

/**
 * How the whole slider looks and moves, and which slide stands in when no other is shown. The view
 * comes first and the form shows only its own settings (design section 3): Hero moves and has an
 * indicator; Peek and Cards never move, have a title and See all, and Cards chooses how many cards
 * show and their shape.
 */
export function DisplayForm({
  document,
  tools,
  errors = {},
  seeAllLink = null,
  onChange,
}: {
  readonly document: SliderDocument;
  readonly tools: SliderTools;
  /** Problems by path (`display.title`). */
  readonly errors?: SliderErrors;
  /** Whether the saved See all link opens now (from the API); null: not known or none. */
  readonly seeAllLink?: SlideLinkStatus | null;
  readonly onChange: (next: SliderDocument) => void;
}) {
  const t = useTranslations('content.sliders');
  const { display, view } = document;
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
  const perView = Array.from(
    { length: limits.maxCardsPerView - limits.minCardsPerView + 1 },
    (_, n) => limits.minCardsPerView + n,
  );
  const heights = view === 'peek' ? PEEK_HEIGHTS : HEIGHTS;
  // A link the API found broken shows until the admin picks another one.
  const linkProblem =
    seeAllLink === null || seeAllLink === 'live' || seeAllLink === 'unknown'
      ? undefined
      : t(`link.${seeAllLink}`);
  return (
    <Card title={t('display.title')}>
      <div className="flex min-w-0 flex-col gap-5">
        <RadioGroup
          legend={t('display.view')}
          name="slider-view"
          value={view}
          disabled={disabled}
          options={VIEWS.map((value) => ({
            value,
            label: t(`view.${value}`),
            help: t(`view-help.${value}`),
          }))}
          onChange={(next) => onChange(withView(document, next as SliderDocument['view']))}
        />
        {view === 'hero' ? null : (
          <>
            <div className="max-w-md">
              <TextField
                label={t('display.row-title')}
                help={
                  errorText(t, errors['display.title'], limits.title) === undefined
                    ? t('display.row-title-help', {
                        n: lengthOf(display.title),
                        max: limits.title,
                      })
                    : undefined
                }
                error={errorText(t, errors['display.title'], limits.title)}
                value={display.title ?? ''}
                disabled={disabled}
                onChange={(event) => set({ title: event.target.value })}
              />
            </div>
            <div className="max-w-xl">
              <SlideTargetFields
                target={display.seeAll}
                error={errors['display.seeAll'] === undefined ? linkProblem : t('missing.see-all')}
                tools={tools}
                title={t('display.see-all')}
                noneHelp={t('display.see-all-none')}
                onChange={(seeAll) => set({ seeAll })}
              />
            </div>
          </>
        )}
        {view === 'cards' ? (
          <>
            <div className="max-w-xs">
              <Select
                label={t('display.cards-per-view')}
                help={t('display.cards-per-view-help')}
                value={String(display.cardsPerView)}
                disabled={disabled}
                options={perView.map((n) => ({
                  value: String(n),
                  label: t('display.cards-option', { n }),
                }))}
                onChange={(event) => set({ cardsPerView: Number(event.target.value) })}
              />
            </div>
            {choice(
              t('display.card-shape'),
              display.cardShape,
              CARD_SHAPES.map((value) => ({ value, label: t(`shape.${value}`) })),
              (cardShape) => set({ cardShape }),
            )}
            <p className="m-0 text-sm text-fg-muted">
              {t('display.cards-help', { min: limits.minCards, max: limits.liveCards })}
            </p>
          </>
        ) : (
          choice(
            t('display.height'),
            display.height,
            heights.map((value) => ({ value, label: t(`height.${value}`) })),
            (height) => set({ height }),
          )
        )}
        {view === 'hero' ? (
          <>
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
          </>
        ) : (
          <p className="m-0 text-sm text-fg-muted">{t('display.edge-help')}</p>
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
