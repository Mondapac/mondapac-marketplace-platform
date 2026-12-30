'use client';

import { Banner, Button, Dialog, SwitchRow, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ApiFailure } from '../api/client.ts';
import { ReasonField, useFirstProblem } from '../dated-settings/reason-field.tsx';
import {
  isValueOutdated,
  marketAt,
  type NextSellerValue,
  type SellerValue,
  type SellerValuePreview,
} from './seller-values.ts';
import { useSentForReview } from '../shared/review-note.tsx';
import { reasonProblem, startInMarket } from '../tax/rates.ts';
import { useTaxCall } from '../tax/use-tax-call.ts';
import { dayInWords, Line, RefusalBanner, useFirstField } from './change-parts.tsx';
import { isStartDay, StartField, type ChosenStart } from './start-field.tsx';

const HOURS_A_DAY = 24;

/** What the dialogs need to know of the setting they change: a payout term, or the commission rate. */
export interface SellerSubject {
  /** `commission-payouts/admin/sellers/<id>/<group>`: its routes are the same for every group. */
  readonly path: string;
  /** The step-up action, which is also the permission. */
  readonly actionKey: string;
  /** What names the setting in a change; nothing when the route already does. */
  readonly names: { readonly setting?: string };
  readonly now: string;
  readonly timeZone: string;
  readonly value: SellerValue;
  readonly words: (value: number) => string;
  /** The number as its field holds it. */
  readonly input: (value: number) => string;
  /** What the field holds as the number the API takes, or null. */
  readonly typed: (text: string) => number | null;
  readonly field: (props: {
    readonly text: string;
    readonly tried: boolean;
    readonly onChange: (text: string) => void;
  }) => ReactNode;
  readonly text: {
    readonly name: string;
    readonly change: string;
    readonly review: string;
    /** To what it applies, and how long it waits. */
    readonly who: string;
    readonly notice: string;
    /** The general value, named as the setting names it. */
    readonly general: (value: string) => string;
    readonly newValue: string;
    readonly ownSwitch: string;
    readonly ownSwitchHelp: string;
    readonly steps: string;
    /** Said when the general value is another one in some categories. */
    readonly categories?: string;
  };
  readonly problemOf: (failure: ApiFailure) => string;
  readonly errorText: (problem: string) => string;
}

interface DialogProps {
  readonly subject: SellerSubject;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** Reads the values again; false when that failed. */
  readonly onReload: () => Promise<boolean>;
}

/**
 * Gives a seller a value of its own, another one, or the general one back, in two steps like a change of
 * the general value: the value and its start, then what the seller really gets, a reason and a two-step
 * code that works for exactly this change.
 */
export function SellerChangeDialog({
  subject,
  toGeneral = false,
  csrfToken,
  onClose,
  onReload,
}: DialogProps & {
  /** Opens with the general value chosen. */
  readonly toGeneral?: boolean;
}) {
  const t = useTranslations('payouts.seller.terms');
  const shared = useTranslations('commission-settings');
  const locale = useLocale();
  const { now, timeZone, value, words, text } = subject;
  const { own: ownNow, market } = value;
  const { send, pending, problem, clear } = useTaxCall(csrfToken, subject.problemOf);
  const sentForReview = useSentForReview();
  const [own, setOwn] = useState(!toGeneral);
  const [typed, setTyped] = useState(() => subject.input(ownNow ?? market));
  const [start, setStart] = useState<ChosenStart>(null);
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState<{
    readonly preview: SellerValuePreview;
    /** The start it was checked for, which the code is given for too. */
    readonly startsOn: ChosenStart;
  } | null>(null);
  const [tries, setTries] = useState(0);
  const [confirms, setConfirms] = useState(0);
  const [backs, setBacks] = useState(0);
  const form = useFirstProblem(checked === null ? tries : confirms);
  useFirstField(form, backs);
  const top = useRef<HTMLDivElement>(null);
  // The second step takes the place of the first: a screen reader starts at what changes.
  useEffect(() => {
    if (checked !== null) top.current?.focus();
  }, [checked]);

  const tried = tries > 0;
  const { name } = text;
  const number = own ? subject.typed(typed) : null;
  const wrong = own && number === null;
  const same = !wrong && number === ownNow;
  const textOf = (value: number | null) =>
    value === null ? text.general(words(market)) : words(value);
  const changeFrom = (startsOn: ChosenStart) => ({
    ...subject.names,
    number,
    startsOn,
    followsId: value.versionId,
  });

  async function check(startsOn = start) {
    setTries((n) => n + 1);
    if (wrong || same || !isStartDay(startsOn, now, timeZone)) return;
    const ask = (day: ChosenStart) =>
      send<SellerValuePreview>('POST', `${subject.path}/preview`, changeFrom(day));
    const shown = await ask(startsOn);
    if (shown === null) return;
    if (startsOn !== null || !shown.tooEarly) return setChecked({ preview: shown, startsOn });
    // As soon as it may, and it has to wait: checked again for the day it then starts on.
    const later = await ask(shown.earliestDay);
    if (later !== null) setChecked({ preview: later, startsOn: shown.earliestDay });
  }

  /** The first day the change may start on, checked at once: the code is for that start. */
  function pickEarliest(earliest: string) {
    setStart(earliest);
    void check(earliest);
  }

  async function confirm({ preview, startsOn }: NonNullable<typeof checked>) {
    setConfirms((n) => n + 1);
    if (reasonProblem(reason) !== null) return;
    const done = await send(
      'POST',
      `${subject.path}/versions`,
      { ...changeFrom(startsOn), reason: reason.trim() },
      { actionKey: subject.actionKey, subject: preview.subject },
    );
    if (done === null) return;
    onClose();
    toast.success(shared('done-scheduled', { name }));
    sentForReview(done);
    await onReload();
  }

  const reload = (
    <Button onClick={() => void onReload().then((read) => read && onClose())}>
      {shared('reload')}
    </Button>
  );
  const refusal =
    problem === null ? null : <RefusalBanner>{subject.errorText(problem)}</RefusalBanner>;
  const leave = () => {
    if (!pending) onClose();
  };

  if (checked === null) {
    return (
      <Dialog
        open
        size="form"
        title={text.change}
        onClose={leave}
        actions={
          <>
            <Button variant="secondary" disabled={pending} onClick={onClose}>
              {shared('close')}
            </Button>
            {isValueOutdated(problem) ? (
              reload
            ) : (
              <Button loading={pending} onClick={() => void check()}>
                {shared('change.check')}
              </Button>
            )}
          </>
        }
      >
        <div ref={form} className="flex flex-col gap-4">
          {refusal}
          {tried && same ? <Banner tone="attention">{t('same')}</Banner> : null}
          <dl className="m-0">
            <Line label={shared('change.now')}>{textOf(ownNow)}</Line>
          </dl>
          {ownNow === null ? null : (
            <SwitchRow
              label={text.ownSwitch}
              help={text.ownSwitchHelp}
              checked={own}
              onCheckedChange={setOwn}
            />
          )}
          {own ? subject.field({ text: typed, tried, onChange: setTyped }) : null}
          <StartField {...{ start, now, timeZone, tried }} onChange={setStart} />
          <p className="m-0 text-sm text-fg-muted">
            {text.who} {text.notice}
          </p>
        </div>
      </Dialog>
    );
  }

  const { preview, startsOn } = checked;
  const { direction, tooEarly, earliestDay, steps } = preview;
  const days = preview.noticeHours / HOURS_A_DAY;
  const earliest = dayInWords(earliestDay, locale);
  const back = () => {
    setChecked(null);
    setTries(0);
    setConfirms(0);
    setBacks((n) => n + 1);
    clear();
  };
  const waits = direction === 'worse' ? 'worse' : 'better';
  return (
    <Dialog
      open
      size="form"
      title={text.review}
      onClose={leave}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={back}>
            {shared('review.back')}
          </Button>
          {isValueOutdated(problem) ? (
            reload
          ) : tooEarly ? (
            <Button loading={pending} onClick={() => pickEarliest(earliestDay)}>
              {shared('review.use-earliest', { day: earliest })}
            </Button>
          ) : (
            <Button loading={pending} onClick={() => void confirm(checked)}>
              {shared('review.confirm')}
            </Button>
          )}
        </>
      }
    >
      <div ref={form} className="flex flex-col gap-4">
        <div ref={top} tabIndex={-1} className="sr-only">
          {text.review}
        </div>
        {refusal}
        {tooEarly ? (
          <Banner tone="attention">
            {days === 0
              ? shared('review.early-none', { day: earliest })
              : t(`early-${waits}`, { days, day: earliest })}
          </Banner>
        ) : null}
        <dl className="m-0 flex flex-col gap-3 wrap-anywhere">
          <Line label={shared('change.now')}>{textOf(preview.before)}</Line>
          <Line label={text.newValue}>{textOf(preview.after)}</Line>
          {tooEarly ? null : (
            <Line label={shared('col.starts')}>
              {startsOn === null
                ? shared('start.at-once')
                : startInMarket(preview.startsAt, locale, timeZone)}
              {days === 0 ? null : (
                <p className="m-0 mt-1 text-sm">{t(`waits-${waits}`, { days })}</p>
              )}
              <p className="m-0 mt-1 text-sm text-fg-muted">
                {text.who} {shared('review.final')}
              </p>
            </Line>
          )}
          {steps.length < 2 ? null : (
            <Line label={text.steps}>
              <ul className="m-0 flex list-disc flex-col gap-1 ps-5">
                {steps.map((step) => (
                  <li key={step.startsAt}>
                    {t('step', {
                      at: startInMarket(step.startsAt, locale, timeZone),
                      before: words(step.before),
                      after: words(step.after),
                    })}
                  </li>
                ))}
              </ul>
            </Line>
          )}
        </dl>
        {preview.categoriesDiffer === true && text.categories !== undefined ? (
          <p className="m-0 text-sm">{text.categories}</p>
        ) : null}
        {tooEarly ? null : (
          <>
            {direction === 'same' ? null : (
              <Banner tone="info">{t(direction === 'worse' ? 'told-now' : 'told-later')}</Banner>
            )}
            <ReasonField
              value={reason}
              tried={confirms > 0}
              help={t('reason-help')}
              onChange={setReason}
            />
            <p className="m-0 text-sm text-fg-muted">{shared('review.code-note')}</p>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** Cancels a change before its start, with a reason and a two-step code given for this one. */
export function SellerCancelDialog({
  subject,
  next,
  csrfToken,
  onClose,
  onReload,
}: DialogProps & { readonly next: NextSellerValue }) {
  const t = useTranslations('payouts.seller.terms');
  const shared = useTranslations('commission-settings');
  const locale = useLocale();
  const { send, pending, problem } = useTaxCall(csrfToken, subject.problemOf);
  const [reason, setReason] = useState('');
  const [tries, setTries] = useState(0);
  const form = useFirstProblem(tries);
  const { value, words, text } = subject;
  const { name } = text;
  const textOf = (own: number | null, market = value.market) =>
    own === null ? text.general(words(market)) : words(own);

  async function confirm() {
    setTries((n) => n + 1);
    if (reasonProblem(reason) !== null) return;
    const done = await send(
      'POST',
      `${subject.path}/versions/${encodeURIComponent(next.id)}/cancel`,
      { reason: reason.trim() },
      { actionKey: subject.actionKey, subject: `cancel:${next.id}` },
    );
    if (done === null) return;
    onClose();
    toast.success(shared('cancel.done', { name }));
    await onReload();
  }

  return (
    <Dialog
      open
      size="form"
      title={shared('cancel.title', { name })}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {shared('cancel.keep')}
          </Button>
          {isValueOutdated(problem) ? (
            <Button onClick={() => void onReload().then((read) => read && onClose())}>
              {shared('reload')}
            </Button>
          ) : (
            <Button variant="destructive-solid" loading={pending} onClick={() => void confirm()}>
              {shared('cancel.confirm')}
            </Button>
          )}
        </>
      }
    >
      <div ref={form} className="flex flex-col gap-4">
        {problem === null ? null : <RefusalBanner>{subject.errorText(problem)}</RefusalBanner>}
        <p className="m-0 wrap-anywhere">
          {t('cancel-body', {
            value: textOf(next.number, marketAt(value, next.startsAt)),
            at: startInMarket(next.startsAt, locale, subject.timeZone),
            now: textOf(value.own),
          })}
        </p>
        {next.sellerTold ? <Banner tone="info">{t('cancel-told')}</Banner> : null}
        <ReasonField
          value={reason}
          tried={tries > 0}
          help={shared('cancel.reason-help')}
          onChange={setReason}
        />
        <p className="m-0 text-sm text-fg-muted">{shared('review.code-note')}</p>
      </div>
    </Dialog>
  );
}
