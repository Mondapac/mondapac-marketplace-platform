'use client';

import {
  Button,
  InspectorPanel,
  SegmentedControl,
  SwitchRow,
  TextAreaField,
  TextField,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, type ReactNode } from 'react';
import { instantToLocal, localToInstant } from '../slides/zone-time.ts';
import { SlideFrame } from './slide-frame.tsx';
import { SlideOfferFields } from './slide-offer.tsx';
import { SlidePictureFields } from './slide-picture.tsx';
import { SlideTargetFields } from './slide-target.tsx';
import { lengthOf, type SliderErrors, type TextFieldName } from './slider-document.ts';
import { errorText, slideName, type SliderTools } from './slider-tools.ts';
import {
  BACKGROUNDS,
  SLIDE_STYLES,
  TEXT_SIDES,
  type Slide,
  type SliderDisplay,
  type SlideStyle,
  type SlideTarget,
  type SlideWhen,
} from './slider-types.ts';

/** A few choices side by side with their name above. */
function Choice<T extends string>({
  label,
  help,
  value,
  options,
  disabled,
  onChange,
}: {
  readonly label: string;
  readonly help?: string;
  readonly value: T;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly disabled: boolean;
  readonly onChange: (value: T) => void;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-sm font-medium text-fg">{label}</span>
      <SegmentedControl
        label={label}
        value={value}
        disabled={disabled}
        className="w-full [&>*]:flex-1 [&>*]:px-1.5"
        options={options}
        onChange={(next) => onChange(next as T)}
        {...(help === undefined ? {} : { note: help })}
      />
    </div>
  );
}

/**
 * One slide in a side panel. It edits the draft of the page behind it as the admin types, so Done
 * only closes it; nothing is saved before Save draft. `focus`: open at the link (Fix link).
 */
export function SlidePanel({
  slide,
  index,
  height,
  errors,
  focusTarget,
  tools,
  onChange,
  onClose,
}: {
  readonly slide: Slide;
  readonly index: number;
  readonly height: SliderDisplay['height'];
  readonly errors: SliderErrors;
  readonly focusTarget: boolean;
  readonly tools: SliderTools;
  /** `change` gives the next slide from the newest one: an upload ends after other edits. */
  readonly onChange: (change: (now: Slide) => Slide) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.sliders');
  const link = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusTarget) return;
    // After the panel has put the focus on its title.
    const field = link.current?.querySelector<HTMLElement>('[data-field="target"]');
    field?.scrollIntoView?.({ block: 'center' });
    field?.focus({ preventScroll: true });
  }, [focusTarget, slide.id]);

  const { limits, disabled } = tools;
  const only = slide.style === 'picture-only';
  const set = (patch: Partial<Slide>) => onChange((now) => ({ ...now, ...patch }));
  const errorAt = (place: string) => errors[`slides[${index}].${place}`];
  const status = tools.facts.linkOf(slide);
  const problem =
    status === null || status === 'live' || status === 'unknown' ? undefined : t(`link.${status}`);

  const words = (field: TextFieldName, optional: boolean): ReactNode => {
    const max = limits[field];
    const used = lengthOf(slide[field]);
    const shared = {
      label: t(`slide.${field}`),
      ...(optional ? { optionalLabel: t('optional') } : {}),
      value: slide[field] ?? '',
      autoComplete: 'off',
      disabled,
      error: errorText(t, errorAt(field), max),
    };
    const count = t('slide.count', { used, max });
    return field === 'text' ? (
      <TextAreaField
        {...shared}
        rows={3}
        counter={count}
        onChange={(event) => set({ [field]: event.target.value })}
      />
    ) : (
      <TextField
        {...shared}
        help={count}
        onChange={(event) => set({ [field]: event.target.value })}
      />
    );
  };

  return (
    <InspectorPanel
      title={t('slide.title')}
      subtitle={slideName(slide, index, t)}
      recordKey={slide.id}
      closeLabel={t('slide.close')}
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-3">
          <p className="m-0 text-sm text-fg-muted">{disabled ? null : t('slide.not-saved')}</p>
          <Button type="button" onClick={onClose}>
            {t('slide.done')}
          </Button>
        </div>
      }
    >
      <div ref={link} className="flex min-w-0 flex-col gap-5">
        <SlideFrame slide={slide} device="phone" height={height} tools={tools} />
        <Choice<SlideStyle>
          label={t('slide.style')}
          help={t(`style-help.${slide.style}`)}
          value={slide.style}
          disabled={disabled}
          options={SLIDE_STYLES.map((value) => ({ value, label: t(`style.${value}`) }))}
          onChange={(style) => set({ style })}
        />
        <SlidePictureFields
          slide={slide}
          tools={tools}
          errorAt={errorAt}
          onChange={(change) => onChange((now) => ({ ...now, picture: change(now.picture) }))}
        />
        {only ? null : (
          <>
            {words('label', true)}
            {words('headline', false)}
            {words('text', true)}
            {words('buttonLabel', true)}
            <Choice
              label={t('slide.text-side')}
              value={slide.textSide}
              disabled={disabled}
              options={TEXT_SIDES.map((value) => ({ value, label: t(`side.${value}`) }))}
              onChange={(textSide) => set({ textSide })}
            />
            {slide.style === 'beside' ? (
              <Choice
                label={t('slide.background')}
                value={slide.background}
                disabled={disabled}
                options={BACKGROUNDS.map((value) => ({ value, label: t(`background.${value}`) }))}
                onChange={(background) => set({ background })}
              />
            ) : null}
          </>
        )}
        <SlideTargetFields
          key={slide.id}
          target={slide.target}
          error={errorText(t, errorAt('target') ?? errorAt('target.id')) ?? problem}
          tools={tools}
          onChange={(target) => set({ target })}
        />
        <WhenFields
          when={slide.when}
          target={slide.target}
          tools={tools}
          errorAt={errorAt}
          onChange={(when) => set({ when })}
        />
        <SwitchRow
          label={t('slide.sponsored')}
          help={t('slide.sponsored-help')}
          checked={slide.sponsored}
          disabled={disabled}
          onCheckedChange={(sponsored) => set({ sponsored })}
        />
      </div>
    </InspectorPanel>
  );
}

/** An instant as the API writes it, so the same time is never a change. */
const instantOf = (local: string, zone: string): string | null =>
  localToInstant(local, zone)?.replace('.000Z', 'Z') ?? null;

function WhenFields({
  when,
  target,
  tools,
  errorAt,
  onChange,
}: {
  readonly when: SlideWhen;
  readonly target: SlideTarget | null;
  readonly tools: SliderTools;
  readonly errorAt: (place: string) => SliderErrors[string] | undefined;
  readonly onChange: (when: SlideWhen) => void;
}) {
  const t = useTranslations('content.sliders');
  const { zone, disabled } = tools;
  const localOf = (instant: string | null) =>
    instant === null ? '' : instantToLocal(instant, zone);
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Choice
        label={t('when.title')}
        value={when.kind}
        disabled={disabled}
        options={(['always', 'dates', 'offer'] as const).map((value) => ({
          value,
          label: t(`when.${value}`),
        }))}
        onChange={(kind) =>
          onChange(
            kind === 'always'
              ? { kind }
              : kind === 'dates'
                ? { kind, startsAt: null, endsAt: null }
                : {
                    kind,
                    offer:
                      target?.kind === 'product'
                        ? { kind: 'product-special', productId: target.id }
                        : { kind: 'first-order' },
                    showLine: true,
                  },
          )
        }
      />
      {when.kind === 'offer' ? (
        <>
          <SlideOfferFields
            when={when}
            target={target}
            tools={tools}
            errorAt={errorAt}
            onChange={onChange}
          />
          {errorAt('when') === undefined ? null : (
            <p role="alert" className="m-0 text-sm text-critical-fg">
              {t('offer.not-fallback')}
            </p>
          )}
        </>
      ) : null}
      {when.kind === 'dates' ? (
        <>
          <div className="grid gap-3">
            {(['startsAt', 'endsAt'] as const).map((end) => (
              <TextField
                key={end}
                label={t(`when.${end}`)}
                optionalLabel={t('optional')}
                type="datetime-local"
                value={localOf(when[end])}
                disabled={disabled}
                error={errorAt(`when.${end}`) === undefined ? undefined : t('error.before-start')}
                onChange={(event) =>
                  onChange({ ...when, [end]: instantOf(event.target.value, zone) })
                }
              />
            ))}
          </div>
          {errorAt('when') === undefined ? null : (
            <p role="alert" className="m-0 text-sm text-critical-fg">
              {t('when.no-dates')}
            </p>
          )}
          <p className="m-0 text-sm text-fg-muted">{t('when.zone', { zone })}</p>
        </>
      ) : null}
    </div>
  );
}
