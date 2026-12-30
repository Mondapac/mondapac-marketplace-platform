'use client';

import { ActionRow, Badge, Banner, Button, Card, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { CATEGORIES_HREF } from '../commission-settings/category-types.ts';
import { DecisionHistory, Line, NextChangeDialog } from '../commission-settings/change-parts.tsx';
import {
  SellerCancelDialog,
  SellerChangeDialog,
  type SellerSubject,
} from '../commission-settings/seller-dialogs.tsx';
import {
  marketAt,
  sellerValueProblemOf,
  type NextSellerValue,
} from '../commission-settings/seller-values.ts';
import { COMMISSION_HREF, type CommissionField } from '../commission-settings/types.ts';
import { inputText, typedValue } from '../commission-settings/values.ts';
import { percentOf, startInMarket } from '../tax/rates.ts';
import { RATE_EDIT_PERMISSION, type CommissionRate } from './types.ts';

const RATE = 'rateBps';
/** The shared texts of these name payout terms, or "the general value". */
const OWN_ERRORS: ReadonlySet<string> = new Set([
  ...['denied', 'unavailable', 'values-unavailable', 'general-pending'],
]);

/**
 * A seller's commission rate (COM-02, ADR-0077): what it pays now, what it would pay without a rate
 * of its own, what it pays for its exclusive customers, and the change that comes next. A change is
 * scheduled with a reason and a two-step code and never edited; before its start it can be cancelled.
 * The server decides every rule and how long a change waits.
 */
export function CommissionRateCard({
  initial,
  canEdit,
  csrfToken,
}: {
  readonly initial: CommissionRate;
  readonly canEdit: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('commission');
  const shared = useTranslations('commission-settings');
  const one = useTranslations('payouts.seller.terms');
  const locale = useLocale();
  const [rate, setRate] = useState(initial);
  const [open, setOpen] = useState<'change' | 'back' | 'view' | 'cancel' | null>(null);
  const [history, setHistory] = useState(false);
  const [outdated, setOutdated] = useState(false);
  const path = `commission-payouts/admin/sellers/${encodeURIComponent(rate.sellerId)}/commission-rate`;
  const { setting, exclusive, now, timeZone, versions } = rate;
  const { own, market, next, marketNext } = setting;
  const field: CommissionField = {
    name: RATE,
    min: setting.min,
    max: setting.max,
    higherIsWorse: true,
  };
  const close = () => setOpen(null);
  // A change swaps the buttons: the one that opened the dialog is gone, so the focus goes to what took its place.
  const actions = useRef<HTMLDivElement>(null);
  const read = useRef(initial);
  useEffect(() => {
    if (read.current === rate) return;
    read.current = rate;
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (lost) actions.current?.querySelector('button')?.focus();
  }, [rate]);

  /** Reads the rate again; false when that failed and the card still shows the old answers. */
  async function reload(): Promise<boolean> {
    const fresh = await callApi<CommissionRate>('GET', path);
    if (fresh.ok) setRate(fresh.body);
    else if (fresh.failure.status === 401) window.location.assign('/session-ended');
    setOutdated(!fresh.ok);
    return fresh.ok;
  }

  const at = (iso: string) => startInMarket(iso, locale, timeZone);
  const words = (bps: number) => percentOf(bps, locale);
  const nextValue = ({ number, startsAt }: NextSellerValue) =>
    number === null
      ? t('general-now', { value: words(marketAt(setting, startsAt)) })
      : words(number);
  const generalNext =
    marketNext === null
      ? null
      : t('general-next', { value: words(marketNext.number), at: at(marketNext.startsAt) });

  const subject: SellerSubject = {
    ...{ path, now, timeZone, words, value: setting, names: {} },
    actionKey: RATE_EDIT_PERMISSION,
    input: (bps) => inputText(RATE, bps),
    typed: (text) => typedValue(field, text),
    field: ({ text, tried, onChange }) => (
      <TextField
        label={shared('field.rateBps.label')}
        help={shared('field.rateBps.help')}
        inputMode="decimal"
        autoComplete="off"
        dir="ltr"
        value={text}
        error={
          tried && typedValue(field, text) === null
            ? shared('value-invalid', { min: words(field.min), max: words(field.max) })
            : undefined
        }
        onChange={(event) => onChange(event.target.value)}
      />
    ),
    text: {
      name: t('name'),
      change: t('change-title'),
      review: t('review-title'),
      who: shared('setting.general-rate.who'),
      notice: t('notice'),
      general: (value) => t('general-now', { value }),
      newValue: t('new-rate'),
      ownSwitch: t('own-switch'),
      ownSwitchHelp: t('own-switch-help', { value: words(market) }),
      steps: t('steps'),
      categories: t('categories-review'),
    },
    problemOf: sellerValueProblemOf,
    errorText: (problem) =>
      OWN_ERRORS.has(problem) ? t(`error.${problem}`) : one(`error.${problem}`),
  };
  const dialog = { subject, csrfToken, onClose: close, onReload: reload };

  return (
    <Card title={t('title')}>
      <div className="flex flex-col gap-4">
        {outdated ? <Banner tone="attention">{shared('reload-failed')}</Banner> : null}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="m-0 max-w-prose text-sm text-fg-muted">
            {t('intro')}{' '}
            <Link
              href={COMMISSION_HREF}
              className="font-medium whitespace-nowrap text-link underline"
            >
              {t('general-page')}
            </Link>
          </p>
          <Button variant="secondary" aria-haspopup="dialog" onClick={() => setHistory(true)}>
            {shared('history.open')}
          </Button>
        </div>
        <dl className="m-0 grid gap-4 sm:grid-cols-2">
          <Line label={t('current')}>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <strong className="text-2xl tabular-nums">{words(rate.rateBps)}</strong>
              <Badge tone={own === null ? 'neutral' : 'info'}>{t(`source.${rate.source}`)}</Badge>
            </span>
          </Line>
          {own === null ? null : (
            <Line label={t('without')}>
              {t('general-value', { value: words(market) })}
              {generalNext === null ? null : (
                <p className="m-0 mt-1 text-sm text-fg-muted">{generalNext}</p>
              )}
            </Line>
          )}
          <Line label={t('exclusive')}>
            {exclusive === null ? t('exclusive-same') : words(exclusive.rateBps)}
            {exclusive === null ? null : (
              <p className="m-0 mt-1 text-sm text-fg-muted">
                {shared('exclusive-value', {
                  off: words(exclusive.reductionBps),
                  floor: words(exclusive.floorBps),
                  months: shared('months', { count: exclusive.months }),
                })}
              </p>
            )}
          </Line>
          <Line label={shared('col.next')}>
            {next !== null
              ? shared('next-from', { value: nextValue(next), at: at(next.startsAt) })
              : own === null && generalNext !== null
                ? generalNext
                : shared('no-next')}
          </Line>
        </dl>
        {own === null ? null : <p className="m-0 text-sm text-fg-muted">{t('own-note')}</p>}
        {setting.categoriesDiffer === true ? (
          <p className="m-0 text-sm text-fg-muted">
            {t(own === null ? 'categories-general' : 'categories-own')}{' '}
            <Link href={CATEGORIES_HREF} className="font-medium text-link underline">
              {t('categories-page')}
            </Link>
          </p>
        ) : null}
        {next !== null && canEdit ? (
          <p className="m-0 text-sm text-fg-muted">{t('waits-note')}</p>
        ) : null}
        <div ref={actions}>
          {next !== null ? (
            <ActionRow>
              <Button
                variant="secondary"
                aria-label={shared('view-label', { name: t('name') })}
                onClick={() => setOpen('view')}
              >
                {t('view-next')}
              </Button>
            </ActionRow>
          ) : canEdit ? (
            <ActionRow>
              <Button variant="secondary" onClick={() => setOpen('change')}>
                {t(own === null ? 'give' : 'change')}
              </Button>
              {own === null ? null : (
                <Button variant="secondary" onClick={() => setOpen('back')}>
                  {t('back')}
                </Button>
              )}
            </ActionRow>
          ) : null}
        </div>
      </div>
      <DecisionHistory
        decisions={versions.map(({ number, ...version }) => ({
          ...version,
          name: t('name'),
          value: number === null ? t('general') : words(number),
        }))}
        timeZone={timeZone}
        title={t('history-title')}
        empty={one('history-empty')}
        open={history}
        onClose={() => setHistory(false)}
      />
      {open === 'change' || open === 'back' ? (
        <SellerChangeDialog {...dialog} toGeneral={open === 'back'} />
      ) : null}
      {open === 'view' && next !== null ? (
        <NextChangeDialog
          decision={versions.find(({ id }) => id === next.id)}
          title={shared('view.title', { name: t('name') })}
          value={nextValue(next)}
          starts={at(next.startsAt)}
          onClose={close}
          onCancel={canEdit && next.cancellable ? () => setOpen('cancel') : null}
        />
      ) : null}
      {open === 'cancel' && next !== null ? <SellerCancelDialog {...dialog} next={next} /> : null}
    </Card>
  );
}
