'use client';

import { Banner, Button, Dialog, SwitchRow, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import {
  dayInWords,
  Line,
  RefusalBanner,
  useFirstField,
} from '../commission-settings/change-parts.tsx';
import {
  PayoutNumberField,
  payoutInput,
  typedPayout,
  usePayoutWords,
} from '../commission-settings/payout-numbers.tsx';
import { isStartDay, StartField, type ChosenStart } from '../commission-settings/start-field.tsx';
import { ReasonField, useFirstProblem } from '../dated-settings/reason-field.tsx';
import { useSentForReview } from '../shared/review-note.tsx';
import { reasonProblem, startInMarket } from '../tax/rates.ts';
import { useTaxCall } from '../tax/use-tax-call.ts';
import { areTermsOutdated, termsProblemOf } from './seller-errors.ts';
import {
  marketAt,
  TERMS_EDIT_PERMISSION,
  type NextSellerTerm,
  type PayoutTerms,
  type SellerTerm,
  type SellerTermPreview,
} from './seller-types.ts';

const HOURS_A_DAY = 24;

interface DialogProps {
  readonly terms: PayoutTerms;
  readonly term: SellerTerm;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** Reads the terms again; false when that failed. */
  readonly onReload: () => Promise<boolean>;
}

const pathOf = ({ sellerId }: PayoutTerms) =>
  `commission-payouts/admin/sellers/${encodeURIComponent(sellerId)}/payout-terms`;

/**
 * Gives a seller a payout term of its own, another one, or the general one back, in two steps like a change
 * of the general value: the value and its start, then what the seller really gets, a reason and a two-step
 * code that works for exactly this change.
 */
export function TermChangeDialog({ terms, term, csrfToken, onClose, onReload }: DialogProps) {
  const t = useTranslations('payouts.seller.terms');
  const shared = useTranslations('commission-settings');
  const locale = useLocale();
  const { currency, timeZone, now } = terms;
  const { setting, own: ownNow, market } = term;
  const words = usePayoutWords(currency);
  const { send, pending, problem, clear } = useTaxCall(csrfToken, termsProblemOf);
  const sentForReview = useSentForReview();
  const [own, setOwn] = useState(true);
  const [typed, setTyped] = useState(() => payoutInput(setting, ownNow ?? market, currency));
  const [start, setStart] = useState<ChosenStart>(null);
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState<{
    readonly preview: SellerTermPreview;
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
  const name = shared(`setting.${setting}.name`);
  const number = own ? typedPayout(setting, term, typed, currency) : null;
  const wrong = own && number === null;
  const same = !wrong && number === ownNow;
  const textOf = (value: number | null) =>
    value === null ? t('general-now', { value: words(setting, market) }) : words(setting, value);
  const changeFrom = (startsOn: ChosenStart) => ({
    setting,
    number,
    startsOn,
    followsId: term.versionId,
  });

  async function check(startsOn = start) {
    setTries((n) => n + 1);
    if (wrong || same || !isStartDay(startsOn, now, timeZone)) return;
    const ask = (day: ChosenStart) =>
      send<SellerTermPreview>('POST', `${pathOf(terms)}/preview`, changeFrom(day));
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
      `${pathOf(terms)}/versions`,
      { ...changeFrom(startsOn), reason: reason.trim() },
      { actionKey: TERMS_EDIT_PERMISSION, subject: preview.subject },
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
  const refusal = problem === null ? null : <RefusalBanner>{t(`error.${problem}`)}</RefusalBanner>;
  const leave = () => {
    if (!pending) onClose();
  };

  if (checked === null) {
    return (
      <Dialog
        open
        size="form"
        title={shared(`setting.${setting}.one-change`)}
        onClose={leave}
        actions={
          <>
            <Button variant="secondary" disabled={pending} onClick={onClose}>
              {shared('close')}
            </Button>
            {areTermsOutdated(problem) ? (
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
              label={t('own-switch')}
              help={t('own-switch-help', { value: words(setting, market) })}
              checked={own}
              onCheckedChange={setOwn}
            />
          )}
          {own ? (
            <PayoutNumberField
              setting={setting}
              range={term}
              currency={currency}
              text={typed}
              tried={tried}
              onChange={setTyped}
            />
          ) : null}
          <StartField {...{ start, now, timeZone, tried }} onChange={setStart} />
          <p className="m-0 text-sm text-fg-muted">
            {shared(`setting.${setting}.who`)} {shared(`setting.${setting}.notice`)}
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
      title={shared(`setting.${setting}.one-review`)}
      onClose={leave}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={back}>
            {shared('review.back')}
          </Button>
          {areTermsOutdated(problem) ? (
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
          {shared(`setting.${setting}.one-review`)}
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
          <Line label={shared('review.new')}>{textOf(preview.after)}</Line>
          {tooEarly ? null : (
            <Line label={shared('col.starts')}>
              {startsOn === null
                ? shared('start.at-once')
                : startInMarket(preview.startsAt, locale, timeZone)}
              {days === 0 ? null : (
                <p className="m-0 mt-1 text-sm">{t(`waits-${waits}`, { days })}</p>
              )}
              <p className="m-0 mt-1 text-sm text-fg-muted">
                {shared(`setting.${setting}.who`)} {shared('review.final')}
              </p>
            </Line>
          )}
          {steps.length < 2 ? null : (
            <Line label={t('steps')}>
              <ul className="m-0 flex list-disc flex-col gap-1 ps-5">
                {steps.map((step) => (
                  <li key={step.startsAt}>
                    {t('step', {
                      at: startInMarket(step.startsAt, locale, timeZone),
                      before: words(setting, step.before),
                      after: words(setting, step.after),
                    })}
                  </li>
                ))}
              </ul>
            </Line>
          )}
        </dl>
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
export function TermCancelDialog({
  terms,
  term,
  next,
  csrfToken,
  onClose,
  onReload,
}: DialogProps & { readonly next: NextSellerTerm }) {
  const t = useTranslations('payouts.seller.terms');
  const shared = useTranslations('commission-settings');
  const locale = useLocale();
  const words = usePayoutWords(terms.currency);
  const { send, pending, problem } = useTaxCall(csrfToken, termsProblemOf);
  const [reason, setReason] = useState('');
  const [tries, setTries] = useState(0);
  const form = useFirstProblem(tries);
  const name = shared(`setting.${term.setting}.name`);
  const textOf = (own: number | null, market = term.market) =>
    own === null
      ? t('general-now', { value: words(term.setting, market) })
      : words(term.setting, own);

  async function confirm() {
    setTries((n) => n + 1);
    if (reasonProblem(reason) !== null) return;
    const done = await send(
      'POST',
      `${pathOf(terms)}/versions/${encodeURIComponent(next.id)}/cancel`,
      { reason: reason.trim() },
      { actionKey: TERMS_EDIT_PERMISSION, subject: `cancel:${next.id}` },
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
          {areTermsOutdated(problem) ? (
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
        {problem === null ? null : <RefusalBanner>{t(`error.${problem}`)}</RefusalBanner>}
        <p className="m-0 wrap-anywhere">
          {t('cancel-body', {
            value: textOf(next.number, marketAt(term, next.startsAt)),
            at: startInMarket(next.startsAt, locale, terms.timeZone),
            now: textOf(term.own),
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
