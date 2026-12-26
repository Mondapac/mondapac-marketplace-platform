'use client';

import { Button, SwitchRow, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { dateFormat } from '../../shared/intl.ts';
import { localToInstant } from '../slides/zone-time.ts';
import { EditorCard, RadioCards, type PopupSectionProps } from './popup-fields.tsx';
import { followsOffer, triggerAllowed } from './popup-form.ts';
import {
  FREQUENCIES,
  FREQUENCY_PRESETS,
  WINDOW_PRESETS,
  frequencyOf,
  isWindowAhead,
  windowOf,
} from './popup-schedule.ts';
import {
  MAX_WINDOW_DAYS,
  PAGE_NUMBER_MAX,
  PAGE_NUMBER_MIN,
  TRIGGERS,
  namesOffer,
  type PopupOfferView,
} from './popup-types.ts';

/** Why the popup cannot end with its offer; null: it can. */
function offerEndProblem(
  offer: PopupSectionProps['form']['offer'],
  view: PopupOfferView | undefined,
): 'no-offer' | 'first-order' | 'unknown' | 'no-end' | null {
  if (offer === null || !namesOffer(offer)) return 'no-offer';
  if (offer.kind === 'first-order') return 'first-order';
  if (view?.status !== 'found') return 'unknown';
  return view.endsAt === null ? 'no-end' : null;
}

/**
 * "When and how often": what opens the popup, how often one browser sees it (three ready choices or
 * its own numbers) and the live window. A ready choice only fills the fields. A
 * sign-up form opens from a page of the visit on, and is the only one that may have no end date.
 */
export function PopupTimingSection({
  form,
  baseline,
  errorOf,
  change,
  zone,
  offer,
  endsAt,
}: PopupSectionProps & {
  /** The IANA zone dates are shown and typed in. */
  readonly zone: string;
  /** The linked offer as it stands now, when it could be read. */
  readonly offer: PopupOfferView | undefined;
  /** The end approval would set now: the form's own, or the offer's (`withOfferEnd`). */
  readonly endsAt: string;
}) {
  const t = useTranslations('content.popups.editor');
  const locale = useLocale();
  // Custom keeps its fields open while they hold the numbers of a ready choice.
  const [custom, setCustom] = useState(false);
  const frequency = custom ? 'custom' : frequencyOf(form);

  const written = (local: string): string | null => {
    const instant = localToInstant(local, zone);
    return instant === null
      ? null
      : dateFormat(locale, {
          dateStyle: 'long',
          timeStyle: 'short',
          timeZone: zone,
        }).format(new Date(instant));
  };
  const starts = written(form.startsAt);
  const signUp = form.layout === 'sign-up';
  const ends = form.noEnd ? null : written(endsAt);
  const following = followsOffer(form);
  const offerProblem = offerEndProblem(form.offer, offer);
  const offerEnds = offer?.endsAt ?? null;
  const start = localToInstant(form.startsAt, zone);
  const capped =
    following &&
    offerEnds !== null &&
    start !== null &&
    Date.parse(offerEnds) - Date.parse(start) > MAX_WINDOW_DAYS * 86_400_000;

  const delay = (
    <TextField
      label={t('delay')}
      inputMode="numeric"
      value={form.delaySeconds}
      error={errorOf('delaySeconds')}
      help={t('delay-help')}
      onChange={(event) => change({ delaySeconds: event.target.value }, 'delaySeconds')}
    />
  );
  return (
    <EditorCard section="timing" title={t('section.timing')}>
      {signUp ? (
        <fieldset className="m-0 min-w-0 border-0 p-0">
          <legend className="mb-1.5 p-0 text-sm font-medium text-fg">{t('trigger')}</legend>
          <div className="grid gap-5 sm:grid-cols-2">
            <TextField
              label={t('page-number')}
              inputMode="numeric"
              value={form.pageNumber}
              error={errorOf('pageNumber')}
              help={t('page-number-help', { min: PAGE_NUMBER_MIN, max: PAGE_NUMBER_MAX })}
              onChange={(event) => change({ pageNumber: event.target.value }, 'pageNumber')}
            />
            {delay}
          </div>
        </fieldset>
      ) : (
        <RadioCards
          legend={t('trigger')}
          value={form.trigger}
          error={errorOf('trigger')}
          options={TRIGGERS.map((trigger) => {
            const allowed = triggerAllowed(trigger, form);
            return {
              value: trigger,
              label: t(`trigger-option.${trigger}`),
              help: allowed
                ? t(`trigger-help.${trigger}`)
                : t(form.format === 'top-bar' ? 'trigger-off.top-bar' : 'trigger-off.phones'),
              disabled: !allowed,
            };
          })}
          onChange={(trigger) => change({ trigger }, 'trigger', 'delaySeconds')}
        />
      )}
      {form.trigger === 'delay' ? delay : null}

      <RadioCards
        legend={t('frequency')}
        value={frequency}
        options={FREQUENCIES.map((each) => ({
          value: each,
          label: t(`frequency-option.${each}`),
          help: t(`frequency-help.${each}`),
        }))}
        onChange={(next) => {
          setCustom(next === 'custom');
          if (next !== 'custom') {
            change({ ...FREQUENCY_PRESETS[next], neverAgain: false }, 'maxViews', 'restDays');
          }
        }}
      />
      {frequency === 'custom' ? (
        <>
          <div className="grid gap-5 sm:grid-cols-2">
            <TextField
              label={t('max-views')}
              inputMode="numeric"
              value={form.maxViews}
              error={errorOf('maxViews')}
              help={t('max-views-help')}
              onChange={(event) => change({ maxViews: event.target.value }, 'maxViews')}
            />
            <TextField
              label={t('rest')}
              inputMode="numeric"
              value={form.restDays}
              disabled={form.neverAgain}
              error={errorOf('restDays')}
              help={t('rest-help')}
              onChange={(event) => change({ restDays: event.target.value }, 'restDays')}
            />
          </div>
          <SwitchRow
            label={t('never-again')}
            checked={form.neverAgain}
            changed={form.neverAgain !== baseline.neverAgain}
            onCheckedChange={(checked) => change({ neverAgain: checked }, 'restDays')}
          />
        </>
      ) : null}
      <p className="m-0 text-sm text-fg-muted">
        {t(signUp ? 'frequency-note-sign-up' : 'frequency-note')}
      </p>

      <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
        <legend className="mb-1.5 p-0 text-sm font-medium text-fg">{t('window')}</legend>
        <div className="flex flex-wrap gap-2">
          {WINDOW_PRESETS.map((preset) => (
            <Button
              key={preset}
              size="sm"
              variant="secondary"
              onClick={() =>
                change(
                  {
                    ...windowOf(preset, form.startsAt, new Date(), zone),
                    noEnd: false,
                    endsWithOffer: false,
                  },
                  'startsAt',
                  'endsAt',
                )
              }
            >
              {t(`window-option.${preset}`)}
            </Button>
          ))}
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <TextField
            label={t('starts')}
            type="datetime-local"
            value={form.startsAt}
            error={errorOf('startsAt')}
            onChange={(event) => change({ startsAt: event.target.value }, 'startsAt')}
          />
          {form.noEnd ? null : (
            <TextField
              label={t('ends')}
              type="datetime-local"
              value={endsAt}
              readOnly={following}
              error={errorOf('endsAt')}
              help={
                following
                  ? t(capped ? 'ends-offer-capped' : 'ends-offer', { days: MAX_WINDOW_DAYS })
                  : t('ends-help', { days: MAX_WINDOW_DAYS })
              }
              onChange={(event) => change({ endsAt: event.target.value }, 'endsAt')}
            />
          )}
        </div>
        {signUp ? (
          <SwitchRow
            label={t('no-end')}
            help={t('no-end-help')}
            checked={form.noEnd}
            changed={form.noEnd !== baseline.noEnd}
            // The end kept in the form (30 days after the start at first) is taken while it is still
            // ahead. A form that has run past it starts again now: an end is at most 90 days after
            // the start.
            onCheckedChange={(noEnd) =>
              change(
                noEnd
                  ? { noEnd }
                  : {
                      noEnd,
                      ...(isWindowAhead(form, new Date(), zone)
                        ? {}
                        : windowOf('month', form.startsAt, new Date(), zone)),
                    },
                'startsAt',
                'endsAt',
              )
            }
          />
        ) : (
          <SwitchRow
            label={t('ends-with-offer')}
            help={t(`ends-with-offer-help.${offerProblem ?? 'ready'}`, { days: MAX_WINDOW_DAYS })}
            checked={following}
            changed={following !== followsOffer(baseline)}
            disabled={offerProblem !== null && !following}
            // Turned off, the end the offer gave stays in the field to be changed from.
            onCheckedChange={(checked) =>
              change({ endsWithOffer: checked, ...(checked ? {} : { endsAt }) }, 'endsAt')
            }
          />
        )}
        <p className="m-0 text-sm text-fg-muted" aria-live="polite">
          {t('zone', { zone })}
          {starts === null
            ? null
            : form.noEnd
              ? ` ${t('window-written-no-end', { starts })}`
              : ends === null
                ? null
                : ` ${t('window-written', { starts, ends })}`}
        </p>
      </fieldset>
    </EditorCard>
  );
}
