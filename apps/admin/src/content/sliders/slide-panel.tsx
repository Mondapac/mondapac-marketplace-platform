'use client';

import {
  Button,
  CheckboxRow,
  InspectorPanel,
  SegmentedControl,
  SwitchRow,
  TextAreaField,
  TextField,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, type ReactNode } from 'react';
import { instantToLocal, localToInstant } from '../slides/zone-time.ts';
import { CampaignDatesNote } from '../campaign-dates/campaign-notes.tsx';
import { SlideFrame } from './slide-frame.tsx';
import { SlideOfferFields } from './slide-offer.tsx';
import { SlidePictureFields } from './slide-picture.tsx';
import { SlideTargetFields } from './slide-target.tsx';
import { SiteCategoryPickerField } from '../../shared/picker/site-category-picker-field.tsx';
import { StorePickerField } from '../../shared/picker/store-picker-field.tsx';
import { lengthOf, type SliderErrors, type TextFieldName } from './slider-document.ts';
import { errorText, slideName, type SliderTools } from './slider-tools.ts';
import {
  BACKGROUNDS,
  SHOW_TARGETS_MAX,
  SLIDE_DEVICES,
  SLIDE_STYLES,
  TEXT_SIDES,
  showOf,
  type Slide,
  type SlideShow,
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
  onPreview,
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
  /** Opens the preview window on this slide, over the panel. */
  readonly onPreview: () => void;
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
          <div className="flex shrink-0 gap-2">
            <Button type="button" variant="secondary" onClick={onPreview}>
              {t('preview.open')}
            </Button>
            <Button type="button" onClick={onClose}>
              {t('slide.done')}
            </Button>
          </div>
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
        <CampaignDatesNote
          kind="SLIDE"
          value={tools.campaignsOf(slide.id)}
          zone={tools.zone}
          canOpen={tools.canOpenCampaigns}
        />
        <WhenFields
          when={slide.when}
          target={slide.target}
          tools={tools}
          errorAt={errorAt}
          onChange={(when) => set({ when })}
        />
        <ShowFields
          show={showOf(slide)}
          tools={tools}
          errorAt={errorAt}
          onChange={(show) => set({ show })}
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
        options={(['always', 'dates', 'weekly', 'offer'] as const).map((value) => ({
          value,
          label: t(`when.${value}`),
        }))}
        onChange={(kind) =>
          onChange(
            kind === 'always'
              ? { kind }
              : kind === 'dates'
                ? { kind, startsAt: null, endsAt: null }
                : kind === 'weekly'
                  ? {
                      kind,
                      days: [1, 2, 3, 4, 5, 6, 7],
                      from: '18:00',
                      to: '22:00',
                      startsAt: null,
                      endsAt: null,
                    }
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
      {when.kind === 'weekly' ? (
        <>
          <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
            <legend className="mb-1 text-sm font-medium text-fg">{t('when.days')}</legend>
            <div className="grid grid-cols-2 gap-x-6 gap-y-0 sm:grid-cols-4">
              {WEEK.map((day) => (
                <CheckboxRow
                  key={day}
                  touch
                  label={t(`weekdays.${day}`)}
                  checked={when.days.includes(day)}
                  disabled={disabled}
                  onChange={(event) =>
                    onChange({
                      ...when,
                      days: event.target.checked
                        ? WEEK.filter((d) => d === day || when.days.includes(d))
                        : when.days.filter((d) => d !== day),
                    })
                  }
                />
              ))}
            </div>
            {errorAt('when.days') === undefined ? null : (
              <p role="alert" className="m-0 text-sm text-critical-fg">
                {t('when.no-days')}
              </p>
            )}
          </fieldset>
          <div className="grid grid-cols-2 gap-3">
            {(['from', 'to'] as const).map((end) => (
              <TextField
                key={end}
                label={t(end === 'from' ? 'when.hour-from' : 'when.hour-to')}
                type="time"
                // The end of the day is `24:00` to the API and 00:00 in a time field, as in showcases.
                value={when[end] === '24:00' ? '00:00' : when[end]}
                disabled={disabled}
                {...(end === 'to'
                  ? {
                      help: t('when.to-help'),
                      error:
                        errorAt('when.to') === undefined && errorAt('when.from') === undefined
                          ? undefined
                          : t('when.same-time'),
                    }
                  : {})}
                onChange={(event) => {
                  const typed = event.target.value;
                  onChange({ ...when, [end]: end === 'to' && typed === '00:00' ? '24:00' : typed });
                }}
              />
            ))}
          </div>
          <div className="grid gap-3">
            {(['startsAt', 'endsAt'] as const).map((end) => (
              <TextField
                key={end}
                label={t(`when.weekly-${end}`)}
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
          <p className="m-0 text-sm text-fg-muted">
            {t('when.weekly-zone', { zone: tools.marketZone })}
          </p>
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

const WEEK = [1, 2, 3, 4, 5, 6, 7] as const;

/**
 * Show on (PR 3.1): every screen, phones or wide screens (the site hides it with CSS), and only on
 * some category or store pages. Empty lists: wherever the slider is placed.
 */
function ShowFields({
  show,
  tools,
  errorAt,
  onChange,
}: {
  readonly show: SlideShow;
  readonly tools: SliderTools;
  readonly errorAt: (place: string) => SliderErrors[string] | undefined;
  readonly onChange: (show: SlideShow) => void;
}) {
  const t = useTranslations('content.sliders');
  const { disabled } = tools;
  const listError = (field: 'categories' | 'sellers') =>
    errorAt(`show.${field}`) === undefined
      ? undefined
      : t('show.too-many', { max: SHOW_TARGETS_MAX });
  const field = (key: 'categories' | 'sellers') => ({
    label: t(`show.${key}`),
    help: t(`show.${key}-help`),
    error: listError(key),
    ids: show[key],
    max: SHOW_TARGETS_MAX,
    ordered: false,
    disabled,
    onChange: (ids: string[]) => onChange({ ...show, [key]: ids }),
  });
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Choice
        label={t('show.title')}
        help={t(`show.device-help.${show.device}`)}
        value={show.device}
        disabled={disabled}
        options={SLIDE_DEVICES.map((value) => ({ value, label: t(`show.device.${value}`) }))}
        onChange={(device) => onChange({ ...show, device })}
      />
      <SiteCategoryPickerField {...field('categories')} categories={tools.facts.categories} />
      {tools.canPickStores ? (
        <StorePickerField {...field('sellers')} csrfToken={tools.csrfToken} />
      ) : show.sellers.length > 0 ? (
        <p className="m-0 text-sm text-fg-muted">
          {t('show.sellers-count', { count: show.sellers.length })}
        </p>
      ) : null}
    </div>
  );
}
