'use client';

import { Banner, Button, Dialog, TextField, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { ApiFailure } from '../api/client.ts';
import { ReasonField, useFirstProblem } from '../dated-settings/reason-field.tsx';
import { formatMinor } from '../shipping/money.ts';
import { reasonProblem, startInMarket } from '../tax/rates.ts';
import { useTaxCall } from '../tax/use-tax-call.ts';
import { dayInWords, Line, RefusalBanner, useFirstField } from './change-parts.tsx';
import { commissionProblemOf, isOutdated } from './errors.ts';
import { isPayoutSetting, PayoutNumberField, payoutInput, typedPayout } from './payout-numbers.tsx';
import { isStartDay, StartDayField, StartField, type ChosenStart } from './start-field.tsx';
import {
  COMMISSION_CANCEL_ACTION,
  COMMISSION_PREVIEW_PATH,
  COMMISSION_SCHEDULE_ACTION,
  COMMISSION_VERSIONS_PATH,
  type CommissionField,
  type CommissionPage,
  type CommissionPreview,
  type CommissionSetting,
  type NextCommission,
} from './types.ts';
import { inputText, isWhole, typedValue, useCommissionWords } from './values.ts';

const HOURS_A_DAY = 24;

interface DialogProps {
  readonly page: CommissionPage;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** Reads the page again; false when that failed. */
  readonly onReload: () => Promise<boolean>;
}

/**
 * Changes a commission setting in two steps: the new numbers and their day, then what that does to
 * the sales of the last days, a reason and a two-step code that works for exactly this change. The
 * server decides which way the change goes and how long it has to wait. A refusal, a wrong code or
 * the way back keeps everything typed.
 */
export function CommissionChangeDialog({
  page,
  setting,
  csrfToken,
  onClose,
  onReload,
}: DialogProps & { readonly setting: CommissionSetting }) {
  const t = useTranslations('commission-settings');
  const errors = useTranslations('commission-settings.error');
  const locale = useLocale();
  const { timeZone, currency } = page;
  const { numberText, valueText } = useCommissionWords(currency);
  /** The sellers whose own planned change stands in the way, when the server says so. */
  const [heldUp, setHeldUp] = useState<ApiFailure['details']>();
  const { send, pending, problem, clear } = useTaxCall(csrfToken, (failure) => {
    setHeldUp(failure.details);
    return commissionProblemOf(failure);
  });
  /** Null for the commission and the dispute deadline, which always start on a day. */
  const payout = isPayoutSetting(setting.setting) ? setting.setting : null;
  const [typed, setTyped] = useState(() =>
    setting.fields.map(({ name }) => {
      const now = setting.value?.[name];
      if (now === undefined) return '';
      return payout === null ? inputText(name, now) : payoutInput(payout, now, currency);
    }),
  );
  const [start, setStart] = useState<ChosenStart>(payout === null ? '' : null);
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState<{
    readonly preview: CommissionPreview;
    /** The start it was checked for, which the code is given for too. */
    readonly startsOn: ChosenStart;
  } | null>(null);
  const preview = checked?.preview ?? null;
  const [tries, setTries] = useState(0);
  const [confirms, setConfirms] = useState(0);
  const [backs, setBacks] = useState(0);
  const form = useFirstProblem(preview === null ? tries : confirms);
  useFirstField(form, backs);
  const top = useRef<HTMLDivElement>(null);
  // The second step takes the place of the first: a screen reader starts at what changes.
  useEffect(() => {
    if (preview !== null) top.current?.focus();
  }, [preview]);

  const tried = tries > 0;
  const name = t(`setting.${setting.setting}.name`);
  /** Neither way costs sellers money: it waits only for the next day. */
  const neutral = setting.fields.every(({ higherIsWorse }) => higherIsWorse === null);
  const numberOf = (field: CommissionField, text: string) =>
    payout === null ? typedValue(field, text) : typedPayout(payout, field, text, currency);
  const values = typed.map((text, i) => numberOf(setting.fields[i]!, text));
  const same = setting.fields.every((field, i) => values[i] === setting.value?.[field.name]);
  const dayText = (day: string) => dayInWords(day, locale);

  const changeFrom = (startsOn: ChosenStart) => ({
    setting: setting.setting,
    value: Object.fromEntries(setting.fields.map((field, i) => [field.name, values[i]])),
    startsOn,
    followsId: setting.versionId,
  });

  async function check(startsOn = start) {
    setTries((n) => n + 1);
    if (values.includes(null) || same || !isStartDay(startsOn, page.now, timeZone)) return;
    const ask = (day: ChosenStart) =>
      send<CommissionPreview>('POST', COMMISSION_PREVIEW_PATH, changeFrom(day));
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

  async function confirm({ preview: shown, startsOn }: NonNullable<typeof checked>) {
    setConfirms((n) => n + 1);
    if (reasonProblem(reason) !== null) return;
    const done = await send(
      'POST',
      COMMISSION_VERSIONS_PATH,
      { ...changeFrom(startsOn), reason: reason.trim() },
      { actionKey: COMMISSION_SCHEDULE_ACTION, subject: shown.subject },
    );
    if (done === null) return;
    onClose();
    toast.success(t('done-scheduled', { name }));
    await onReload();
  }

  const reload = (
    <Button onClick={() => void onReload().then((read) => read && onClose())}>{t('reload')}</Button>
  );
  const refusal =
    problem === null ? null : (
      <RefusalBanner>
        {errors(problem, { total: heldUp?.total ?? 0 })}
        {problem === 'seller-changes' ? <SellersInTheWay sellers={heldUp?.sellers ?? []} /> : null}
      </RefusalBanner>
    );
  const leave = () => {
    if (!pending) onClose();
  };

  if (checked === null || preview === null) {
    return (
      <Dialog
        open
        size="form"
        title={t(`setting.${setting.setting}.change`)}
        onClose={leave}
        actions={
          <>
            <Button variant="secondary" disabled={pending} onClick={onClose}>
              {t('close')}
            </Button>
            {isOutdated(problem) ? (
              reload
            ) : (
              <Button loading={pending} onClick={() => void check()}>
                {t('change.check')}
              </Button>
            )}
          </>
        }
      >
        <div ref={form} className="flex flex-col gap-4">
          {refusal}
          {tried && same ? <Banner tone="attention">{t('change.same')}</Banner> : null}
          <dl className="m-0">
            <dt className="text-sm text-fg-muted">{t('change.now')}</dt>
            <dd className="m-0">{valueText(setting.setting, setting.value)}</dd>
          </dl>
          {payout === null
            ? setting.fields.map((field, i) => (
                <TextField
                  key={field.name}
                  label={t(`field.${field.name}.label`)}
                  help={t(`field.${field.name}.help`)}
                  inputMode={isWhole(field.name) ? 'numeric' : 'decimal'}
                  autoComplete="off"
                  dir="ltr"
                  value={typed[i]}
                  error={
                    tried && values[i] === null
                      ? t('value-invalid', {
                          min: numberText(field.name, field.min),
                          max: numberText(field.name, field.max),
                        })
                      : undefined
                  }
                  onChange={(event) =>
                    setTyped((all) => all.map((text, at) => (at === i ? event.target.value : text)))
                  }
                />
              ))
            : setting.fields.map((field, i) => (
                <PayoutNumberField
                  key={field.name}
                  setting={payout}
                  range={field}
                  currency={currency}
                  text={typed[i]!}
                  tried={tried}
                  onChange={(text) => setTyped([text])}
                />
              ))}
          {payout === null ? (
            <StartDayField
              {...{ now: page.now, timeZone, tried }}
              day={start ?? ''}
              onChange={setStart}
            />
          ) : (
            <StartField {...{ start, now: page.now, timeZone, tried }} onChange={setStart} />
          )}
          <p className="m-0 text-sm text-fg-muted">
            {t(`setting.${setting.setting}.who`)}{' '}
            {t(
              payout === null
                ? neutral
                  ? 'change.notice-none'
                  : 'change.notice'
                : `setting.${payout}.notice`,
            )}
          </p>
        </div>
      </Dialog>
    );
  }

  const { worseForSellers, tooEarly, earliestDay } = preview;
  const days = preview.noticeHours / HOURS_A_DAY;
  const back = () => {
    setChecked(null);
    setTries(0);
    setConfirms(0);
    setBacks((n) => n + 1);
    clear();
  };
  return (
    <Dialog
      open
      size="form"
      title={t(`setting.${setting.setting}.review`)}
      onClose={leave}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={back}>
            {t('review.back')}
          </Button>
          {isOutdated(problem) ? (
            reload
          ) : tooEarly ? (
            <Button loading={pending} onClick={() => pickEarliest(earliestDay)}>
              {t('review.use-earliest', { day: dayText(earliestDay) })}
            </Button>
          ) : (
            <Button loading={pending} onClick={() => void confirm(checked)}>
              {t('review.confirm')}
            </Button>
          )}
        </>
      }
    >
      <div ref={form} className="flex flex-col gap-4">
        <div ref={top} tabIndex={-1} className="sr-only">
          {t(`setting.${setting.setting}.review`)}
        </div>
        {refusal}
        {tooEarly ? (
          <Banner tone="attention">
            {t(
              days === 0
                ? 'review.early-none'
                : worseForSellers
                  ? 'review.early-worse'
                  : 'review.early-better',
              { days, day: dayText(earliestDay) },
            )}
          </Banner>
        ) : null}
        <dl className="m-0 flex flex-col gap-3 wrap-anywhere">
          <Line label={t('change.now')}>{valueText(setting.setting, preview.before)}</Line>
          <Line label={t('review.new')}>{valueText(setting.setting, preview.after)}</Line>
          {tooEarly ? null : (
            <Line label={t('col.starts')}>
              {checked.startsOn === null
                ? t('start.at-once')
                : startInMarket(preview.startsAt, locale, timeZone)}
              {payout === null || days === 0 ? null : (
                <p className="m-0 mt-1 text-sm">
                  {t(worseForSellers ? 'start.waits-worse' : 'start.waits-better', { days })}
                </p>
              )}
              <p className="m-0 mt-1 text-sm text-fg-muted">
                {t(`setting.${setting.setting}.who`)} {t('review.final')}
              </p>
            </Line>
          )}
        </dl>
        <SellersOfChange preview={preview} />
        {preview.sales === null ? null : <SalesOfChange preview={preview} sales={preview.sales} />}
        {tooEarly ? null : (
          <>
            <Banner tone="info">
              {t(
                preview.setting === 'dispute-lead-days'
                  ? 'review.told-no-days'
                  : worseForSellers
                    ? 'review.told-now'
                    : 'review.told-later',
              )}
            </Banner>
            <ReasonField
              value={reason}
              tried={confirms > 0}
              help={t('review.reason-help')}
              onChange={setReason}
            />
            <p className="m-0 text-sm text-fg-muted">{t('review.code-note')}</p>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** The first sellers whose planned change stands in the way, each a link to its page. */
export function SellersInTheWay({
  sellers,
}: {
  readonly sellers: NonNullable<NonNullable<ApiFailure['details']>['sellers']>;
}) {
  const t = useTranslations('commission-settings.error');
  return (
    <ul className="m-0 mt-2 flex list-disc flex-col gap-1 ps-5">
      {sellers.map(({ id, name }, i) => (
        <li key={id}>
          <Link href={`/sellers/${encodeURIComponent(id)}`} className="font-medium underline">
            <bdi>{name ?? t('seller-unnamed', { number: i + 1 })}</bdi>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** How many sellers the change touches and, for their deadline, which way it goes. */
function SellersOfChange({
  preview: { setting, sellers, before, after },
}: {
  readonly preview: CommissionPreview;
}) {
  const t = useTranslations('commission-settings.sales');
  return (
    <p className="m-0 text-sm">
      {sellers === null
        ? t('sellers-unknown')
        : t(isPayoutSetting(setting) ? 'sellers-payout' : `sellers-${setting}`, {
            touched: sellers.touched,
            all: sellers.all,
          })}
      {isPayoutSetting(setting) && sellers !== null && sellers.touched < sellers.all
        ? ` ${t('sellers-payout-others')}`
        : null}
      {after.leadDays === undefined
        ? null
        : ` ${t(after.leadDays > (before?.leadDays ?? 0) ? 'less-time' : 'more-time')}`}
    </p>
  );
}

/** What the change would have done to the sales of the last days: a comparison, not a forecast. */
function SalesOfChange({
  preview: { setting, currency },
  sales,
}: {
  readonly preview: CommissionPreview;
  readonly sales: NonNullable<CommissionPreview['sales']>;
}) {
  const t = useTranslations('commission-settings.sales');
  const locale = useLocale();
  const money = (minor: string) => formatMinor(minor, currency, locale);
  const sums = [
    ...(sales.standard === null ? [] : [{ of: 'standard', sum: sales.standard }]),
    { of: 'exclusive', sum: sales.exclusive },
  ];
  const cell = 'px-3 py-2 align-top';
  return (
    <section className="flex flex-col gap-2">
      <h3 className="m-0 text-sm font-semibold">{t('title', { days: sales.days })}</h3>
      <div className="overflow-x-auto rounded-md border border-line">
        <table className="w-full text-sm">
          <caption className="sr-only">{t('title', { days: sales.days })}</caption>
          <thead className="bg-muted text-fg-muted">
            <tr>
              <th scope="col" className={`${cell} text-start font-medium`}>
                {t('col.sales')}
              </th>
              <th scope="col" className={`${cell} text-end font-medium`}>
                {t('col.now')}
              </th>
              <th scope="col" className={`${cell} text-end font-medium`}>
                {t('col.after')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line-row">
            {sums.map(({ of, sum }) => (
              <tr key={of}>
                <th scope="row" className={`${cell} text-start font-normal`}>
                  {t(of)}
                  <span className="block text-fg-muted">{money(sum.base)}</span>
                </th>
                <td className={`${cell} text-end tabular-nums`}>{money(sum.now)}</td>
                <td className={`${cell} text-end tabular-nums`}>{money(sum.after)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="m-0 text-sm text-fg-muted">
        {t(`note-${setting}`)}
        {sales.rewarded.lines === 0
          ? null
          : ` ${t('rewarded', { base: money(sales.rewarded.base) })}`}
      </p>
    </section>
  );
}

/** Cancels a change before its start, with a reason and a two-step code given for this one. */
export function CommissionCancelDialog({
  page,
  setting,
  next,
  csrfToken,
  onClose,
  onReload,
}: DialogProps & { readonly setting: CommissionSetting; readonly next: NextCommission }) {
  const t = useTranslations('commission-settings');
  const errors = useTranslations('commission-settings.error');
  const locale = useLocale();
  const { valueText } = useCommissionWords(page.currency);
  const { send, pending, problem } = useTaxCall(csrfToken, commissionProblemOf);
  const [reason, setReason] = useState('');
  const [tries, setTries] = useState(0);
  const form = useFirstProblem(tries);
  const name = t(`setting.${setting.setting}.name`);

  async function confirm() {
    setTries((n) => n + 1);
    if (reasonProblem(reason) !== null) return;
    const done = await send(
      'POST',
      `${COMMISSION_VERSIONS_PATH}/${encodeURIComponent(next.id)}/cancel`,
      { reason: reason.trim() },
      { actionKey: COMMISSION_CANCEL_ACTION, subject: next.id },
    );
    if (done === null) return;
    onClose();
    toast.success(t('cancel.done', { name }));
    await onReload();
  }

  return (
    <Dialog
      open
      size="form"
      title={t('cancel.title', { name })}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel.keep')}
          </Button>
          {isOutdated(problem) ? (
            <Button onClick={() => void onReload().then((read) => read && onClose())}>
              {t('reload')}
            </Button>
          ) : (
            <Button variant="destructive-solid" loading={pending} onClick={() => void confirm()}>
              {t('cancel.confirm')}
            </Button>
          )}
        </>
      }
    >
      <div ref={form} className="flex flex-col gap-4">
        {problem === null ? null : <RefusalBanner>{errors(problem)}</RefusalBanner>}
        <p className="m-0 wrap-anywhere">
          {t('cancel.body', {
            value: valueText(setting.setting, next.value),
            at: startInMarket(next.startsAt, locale, page.timeZone),
            now: valueText(setting.setting, setting.value),
          })}
        </p>
        {next.sellersTold ? <Banner tone="info">{t('cancel.told')}</Banner> : null}
        <ReasonField
          value={reason}
          tried={tries > 0}
          help={t('cancel.reason-help')}
          onChange={setReason}
        />
        <p className="m-0 text-sm text-fg-muted">{t('review.code-note')}</p>
      </div>
    </Dialog>
  );
}
