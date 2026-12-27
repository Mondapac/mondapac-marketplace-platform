'use client';

import { Banner, Button, Dialog, TextField, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { ReasonField, useFirstProblem } from '../dated-settings/reason-field.tsx';
import { dateFormat } from '../shared/intl.ts';
import { formatMinor } from '../shipping/money.ts';
import { firstStartDay, placeOf, reasonProblem, startInMarket } from '../tax/rates.ts';
import { useTaxCall } from '../tax/use-tax-call.ts';
import { commissionProblemOf, isOutdated } from './errors.ts';
import {
  COMMISSION_CANCEL_ACTION,
  COMMISSION_PREVIEW_PATH,
  COMMISSION_SCHEDULE_ACTION,
  COMMISSION_VERSIONS_PATH,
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
  const { timeZone } = page;
  const { numberText, valueText } = useCommissionWords();
  const { send, pending, problem, clear } = useTaxCall(csrfToken, commissionProblemOf);
  const [typed, setTyped] = useState(() =>
    setting.fields.map(({ name }) => {
      const now = setting.value?.[name];
      return now === undefined ? '' : inputText(name, now);
    }),
  );
  const [day, setDay] = useState('');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<CommissionPreview | null>(null);
  const [tries, setTries] = useState(0);
  const [confirms, setConfirms] = useState(0);
  const form = useFirstProblem(preview === null ? tries : confirms);
  const top = useRef<HTMLDivElement>(null);
  // The second step takes the place of the first: a screen reader starts at what changes.
  useEffect(() => {
    if (preview !== null) top.current?.focus();
  }, [preview]);

  const tried = tries > 0;
  const name = t(`setting.${setting.setting}.name`);
  /** Neither way costs sellers money: it waits only for the next day. */
  const neutral = setting.fields.every(({ higherIsWorse }) => higherIsWorse === null);
  const firstDay = firstStartDay(page.now, timeZone);
  const values = typed.map((text, i) => typedValue(setting.fields[i]!, text));
  const same = setting.fields.every((field, i) => values[i] === setting.value?.[field.name]);
  const dayProblem = day >= firstDay ? undefined : t(day === '' ? 'day-required' : 'day-past');
  const dayText = (iso: string) =>
    dateFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
      new Date(`${iso}T00:00:00Z`),
    );

  const changeFrom = (startsOn: string) => ({
    setting: setting.setting,
    value: Object.fromEntries(setting.fields.map((field, i) => [field.name, values[i]])),
    startsOn,
    followsId: setting.versionId,
  });

  async function check(startsOn = day) {
    setTries((n) => n + 1);
    if (values.includes(null) || same || startsOn < firstDay) return;
    const shown = await send<CommissionPreview>(
      'POST',
      COMMISSION_PREVIEW_PATH,
      changeFrom(startsOn),
    );
    if (shown !== null) setPreview(shown);
  }

  /** The first day the change may start on, checked at once: the code is for that start. */
  function pickEarliest(earliest: string) {
    setDay(earliest);
    void check(earliest);
  }

  async function confirm(shown: CommissionPreview) {
    setConfirms((n) => n + 1);
    if (reasonProblem(reason) !== null) return;
    const done = await send(
      'POST',
      COMMISSION_VERSIONS_PATH,
      { ...changeFrom(day), reason: reason.trim() },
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
  const refusal = problem === null ? null : <Banner tone="critical">{errors(problem)}</Banner>;
  const leave = () => {
    if (!pending) onClose();
  };

  if (preview === null) {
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
            <dd className="m-0">{valueText(setting.value)}</dd>
          </dl>
          {setting.fields.map((field, i) => (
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
          ))}
          <TextField
            type="date"
            label={t('change.day')}
            help={t('change.day-help', { place: placeOf(timeZone) })}
            min={firstDay}
            value={day}
            error={tried ? dayProblem : undefined}
            onChange={(event) => setDay(event.target.value)}
          />
          <p className="m-0 text-sm text-fg-muted">
            {t(`setting.${setting.setting}.who`)}{' '}
            {t(neutral ? 'change.notice-none' : 'change.notice')}
          </p>
        </div>
      </Dialog>
    );
  }

  const { worseForSellers, tooEarly, earliestDay } = preview;
  const days = preview.noticeHours / HOURS_A_DAY;
  const back = () => {
    setPreview(null);
    setTries(0);
    setConfirms(0);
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
            <Button loading={pending} onClick={() => void confirm(preview)}>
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
              neutral
                ? 'review.early-none'
                : worseForSellers
                  ? 'review.early-worse'
                  : 'review.early-better',
              { days, day: dayText(earliestDay) },
            )}
          </Banner>
        ) : null}
        <dl className="m-0 flex flex-col gap-3 wrap-anywhere">
          <Line label={t('change.now')}>{valueText(preview.before)}</Line>
          <Line label={t('review.new')}>{valueText(preview.after)}</Line>
          {tooEarly ? null : (
            <Line label={t('col.starts')}>
              {startInMarket(preview.startsAt, locale, timeZone)}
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

function Line({ label, children }: { readonly label: string; readonly children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className="m-0">{children}</dd>
    </div>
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
        : t(`sellers-${setting}`, { touched: sellers.touched, all: sellers.all })}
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
  const { valueText } = useCommissionWords();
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
        {problem === null ? null : <Banner tone="critical">{errors(problem)}</Banner>}
        <p className="m-0 wrap-anywhere">
          {t('cancel.body', {
            value: valueText(next.value),
            at: startInMarket(next.startsAt, locale, page.timeZone),
            now: valueText(setting.value),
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
