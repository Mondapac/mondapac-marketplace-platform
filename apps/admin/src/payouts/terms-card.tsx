'use client';

import { Badge, Banner, Button, Card, CARD_TABLE } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { DecisionHistory, NextChangeDialog } from '../commission-settings/change-parts.tsx';
import {
  PayoutNumberField,
  payoutInput,
  typedPayout,
  usePayoutWords,
  type PayoutSettingCode,
} from '../commission-settings/payout-numbers.tsx';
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
import { COMMISSION_HREF } from '../commission-settings/types.ts';
import { startInMarket } from '../tax/rates.ts';
import { TERMS_EDIT_PERMISSION, type PayoutTerms, type SellerTerm } from './seller-types.ts';

const HEAD = 'px-4 py-3 text-start font-medium';

interface Open {
  readonly kind: 'change' | 'view' | 'cancel';
  readonly setting: PayoutSettingCode;
}

/**
 * One seller's payout terms (ADR-0077): each value in force, whether it is the seller's own or the general
 * one, and the change that comes next. A change is scheduled with a reason and a two-step code and never
 * edited; before its start it can be cancelled. The server decides every rule and how long a change waits.
 */
export function PayoutTermsCard({
  initial,
  canEdit,
  csrfToken,
}: {
  readonly initial: PayoutTerms;
  readonly canEdit: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('payouts.seller.terms');
  const shared = useTranslations('commission-settings');
  const locale = useLocale();
  const [terms, setTerms] = useState(initial);
  const words = usePayoutWords(terms.currency);
  const [open, setOpen] = useState<Open | null>(null);
  const [history, setHistory] = useState(false);
  const [outdated, setOutdated] = useState(false);
  const close = () => setOpen(null);
  const path = `commission-payouts/admin/sellers/${encodeURIComponent(terms.sellerId)}/payout-terms`;

  /** Reads the terms again; false when that failed and the card still shows the old answers. */
  async function reload(): Promise<boolean> {
    const fresh = await callApi<PayoutTerms>(
      'GET',
      `commission-payouts/admin/sellers/${encodeURIComponent(terms.sellerId)}/payout-terms`,
    );
    if (fresh.ok) setTerms(fresh.body);
    else if (fresh.failure.status === 401) window.location.assign('/session-ended');
    setOutdated(!fresh.ok);
    return fresh.ok;
  }

  const at = (iso: string) => startInMarket(iso, locale, terms.timeZone);
  const nameOf = (setting: PayoutSettingCode) => shared(`setting.${setting}.name`);
  const ownText = (setting: PayoutSettingCode, own: number | null) =>
    own === null ? t('general') : words(setting, own);
  /** The value of the change that comes; the general one as it is on that day. */
  const valueAtNext = (row: SellerTerm, { number, startsAt }: NextSellerValue) =>
    number === null
      ? t('general-now', { value: words(row.setting, marketAt(row, startsAt)) })
      : words(row.setting, number);
  const nextText = (row: SellerTerm) => {
    const { setting, own, next, marketNext } = row;
    if (next !== null) {
      return shared('next-from', {
        value: valueAtNext(row, next),
        at: at(next.startsAt),
      });
    }
    return own === null && marketNext !== null
      ? t('general-next', { value: words(setting, marketNext.number), at: at(marketNext.startsAt) })
      : shared('no-next');
  };
  const chosen = open === null ? undefined : terms.settings.find((r) => r.setting === open.setting);
  const next = chosen?.next ?? null;
  const subjectOf = (row: SellerTerm): SellerSubject => {
    const { currency, now, timeZone } = terms;
    const { setting } = row;
    return {
      ...{ path, now, timeZone, value: row, names: { setting } },
      actionKey: TERMS_EDIT_PERMISSION,
      words: (value) => words(setting, value),
      input: (value) => payoutInput(setting, value, currency),
      typed: (text) => typedPayout(setting, row, text, currency),
      field: (field) => <PayoutNumberField {...{ setting, currency, ...field }} range={row} />,
      text: {
        name: nameOf(setting),
        change: shared(`setting.${setting}.one-change`),
        review: shared(`setting.${setting}.one-review`),
        who: shared(`setting.${setting}.who`),
        notice: shared(`setting.${setting}.notice`),
        general: (value) => t('general-now', { value }),
        newValue: shared('review.new'),
        ownSwitch: t('own-switch'),
        ownSwitchHelp: t('own-switch-help', { value: words(setting, row.market) }),
        steps: t('steps'),
      },
      problemOf: sellerValueProblemOf,
      errorText: (problem) => t(`error.${problem}`),
    };
  };
  const dialog = { csrfToken, onClose: close, onReload: reload };

  return (
    <Card title={t('title')} flush>
      <div className="flex flex-col gap-4 p-5">
        {outdated ? <Banner tone="attention">{shared('reload-failed')}</Banner> : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="m-0 max-w-prose text-sm text-fg-muted">
            {t('about')}{' '}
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
      </div>
      <div className="overflow-x-auto border-t border-line">
        <table className={CARD_TABLE.table}>
          <caption className="sr-only">{t('title')}</caption>
          <thead className={CARD_TABLE.head}>
            <tr>
              {['setting', 'in-force', 'next'].map((column) => (
                <th key={column} scope="col" className={HEAD}>
                  {shared(`col.${column}`)}
                </th>
              ))}
              <th scope="col" className={CARD_TABLE.actionsHead}>
                <span className="sr-only">{shared('col.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody className={CARD_TABLE.body}>
            {terms.settings.map((row) => {
              const { setting, own, market } = row;
              const kind = row.next === null ? 'change' : 'view';
              return (
                <tr key={setting} className={CARD_TABLE.row}>
                  <td className={`${CARD_TABLE.cell} font-medium text-fg`}>{nameOf(setting)}</td>
                  <td className={CARD_TABLE.labelled} data-label={shared('col.in-force')}>
                    <span className="flex flex-wrap items-center gap-2">
                      <span>{words(setting, own ?? market)}</span>
                      {own === null ? null : <Badge tone="attention">{t('own')}</Badge>}
                    </span>
                  </td>
                  <td className={CARD_TABLE.labelled} data-label={shared('col.next')}>
                    <span>{nextText(row)}</span>
                  </td>
                  <td className={CARD_TABLE.actions}>
                    {kind === 'change' && !canEdit ? null : (
                      <Button
                        variant="secondary"
                        aria-label={shared(`${kind}-label`, { name: nameOf(setting) })}
                        onClick={() => setOpen({ kind, setting })}
                      >
                        {shared(`${kind}-button`)}
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <DecisionHistory
        decisions={terms.versions.map(({ setting, number, ...version }) => ({
          ...version,
          name: nameOf(setting),
          value: ownText(setting, number),
        }))}
        timeZone={terms.timeZone}
        title={t('history-title')}
        empty={t('history-empty')}
        open={history}
        onClose={() => setHistory(false)}
      />
      {open?.kind === 'change' && chosen !== undefined ? (
        <SellerChangeDialog {...dialog} subject={subjectOf(chosen)} />
      ) : null}
      {open?.kind === 'view' && chosen !== undefined && next !== null ? (
        <NextChangeDialog
          decision={terms.versions.find(({ id }) => id === next.id)}
          title={shared('view.title', { name: nameOf(open.setting) })}
          value={valueAtNext(chosen, next)}
          starts={at(next.startsAt)}
          onClose={close}
          onCancel={
            canEdit && next.cancellable
              ? () => setOpen({ kind: 'cancel', setting: open.setting })
              : null
          }
        />
      ) : null}
      {open?.kind === 'cancel' && chosen !== undefined && next !== null ? (
        <SellerCancelDialog {...dialog} subject={subjectOf(chosen)} next={next} />
      ) : null}
    </Card>
  );
}
