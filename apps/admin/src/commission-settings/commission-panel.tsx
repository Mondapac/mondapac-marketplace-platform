'use client';

import { Banner, Button, CARD_TABLE, SettingsPage, SettingsSection } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { formatMinor } from '../shipping/money.ts';
import { startInMarket } from '../tax/rates.ts';
import { CATEGORIES_HREF } from './category-types.ts';
import { DecisionHistory, NextChangeDialog } from './change-parts.tsx';
import { CommissionCancelDialog, CommissionChangeDialog } from './commission-dialogs.tsx';
import { PAYOUT_SETTINGS } from './payout-numbers.tsx';
import {
  COMMISSION_PATH,
  type Amount,
  type CommissionPage,
  type CommissionSettingCode,
} from './types.ts';
import { useCommissionWords } from './values.ts';

const COMMISSION_SECTION: readonly CommissionSettingCode[] = ['general-rate', 'exclusive-customer'];
const DISPUTES_SECTION: readonly CommissionSettingCode[] = ['dispute-lead-days'];
const HEAD = 'px-4 py-3 text-start font-medium';

interface Open {
  readonly kind: 'change' | 'view' | 'cancel';
  readonly setting: CommissionSettingCode;
}

/**
 * Settings, Money, Commission and payouts (ADR-0077): the commission, the payout terms and the sellers'
 * dispute deadline in force, the change that comes next, the other places a commission comes from, and the safety
 * limits of payouts. A change is scheduled with a reason and a two-step code and never edited; before
 * its start it can be cancelled. The server answers drive the page.
 */
export function CommissionPanel({
  initial,
  canManage,
  csrfToken,
}: {
  readonly initial: CommissionPage;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('commission-settings');
  const locale = useLocale();
  const [page, setPage] = useState(initial);
  const { valueText } = useCommissionWords(page.currency);
  const [open, setOpen] = useState<Open | null>(null);
  const [history, setHistory] = useState(false);
  const [outdated, setOutdated] = useState(false);
  const close = () => setOpen(null);

  /** Reads the page again; false when that failed and it still shows the old answers. */
  async function reload(): Promise<boolean> {
    const fresh = await callApi<CommissionPage>('GET', COMMISSION_PATH);
    if (fresh.ok) setPage(fresh.body);
    else if (fresh.failure.status === 401) window.location.assign('/session-ended');
    setOutdated(!fresh.ok);
    return fresh.ok;
  }

  const at = (iso: string) => startInMarket(iso, locale, page.timeZone);
  const chosen =
    open === null ? undefined : page.settings.find((row) => row.setting === open.setting);
  const next = chosen?.next ?? null;
  const dialog = { page, csrfToken, onClose: close, onReload: reload };
  const table = { page, canManage, onOpen: setOpen };
  const money = (value: Amount | null) =>
    value === null ? t('safety.none') : formatMinor(value.amount, value.currency, locale);
  const { safety } = page;

  const sources: readonly (readonly [string, string, string])[] = [
    [
      'categories',
      t('other.categories-now', { count: page.categoriesWithDifference }),
      CATEGORIES_HREF,
    ],
    [
      'own-rate',
      t('other.own-rate-now', { count: page.sellersWithOwnRate }),
      '/sellers?ownRate=true',
    ],
    ['plans', t('other.plans-now'), '/memberships/plans'],
    [
      'referral',
      t(page.rewardsAllowed ? 'other.referral-now' : 'other.referral-waits'),
      '/seller-referral',
    ],
  ];
  const limits: readonly (readonly [string, string])[] = [
    ['largest-transfer', money(safety.largestTransfer)],
    ['daily-alert', money(safety.dailyAlert)],
    [
      'bank-wait',
      safety.bankChangeWaitHours === null
        ? t('safety.none')
        : t('safety.hours', { count: safety.bankChangeWaitHours }),
    ],
    [
      'first-payout',
      safety.firstPayoutByAdmin === null
        ? t('safety.none')
        : t(safety.firstPayoutByAdmin ? 'safety.by-admin' : 'safety.automatic'),
    ],
  ];
  const banners = [
    canManage ? null : (
      <Banner key="read-only" tone="info">
        {t('read-only')}
      </Banner>
    ),
    outdated ? (
      <Banner key="outdated" tone="attention">
        {t('reload-failed')}
      </Banner>
    ) : null,
  ].filter((banner) => banner !== null);

  return (
    <SettingsPage
      title={t('title')}
      actions={
        <Button variant="secondary" aria-haspopup="dialog" onClick={() => setHistory(true)}>
          {t('history.open')}
        </Button>
      }
      banner={
        banners.length === 0 ? undefined : <div className="flex flex-col gap-3">{banners}</div>
      }
      overlay={
        <>
          <DecisionHistory
            decisions={page.versions.map(({ setting, value, ...version }) => ({
              ...version,
              name: t(`setting.${setting}.name`),
              value: valueText(setting, value),
            }))}
            timeZone={page.timeZone}
            open={history}
            onClose={() => setHistory(false)}
          />
          {open?.kind === 'change' && chosen !== undefined ? (
            <CommissionChangeDialog {...dialog} setting={chosen} />
          ) : null}
          {open?.kind === 'view' && next !== null ? (
            <NextChangeDialog
              decision={page.versions.find(({ id }) => id === next.id)}
              title={t('view.title', { name: t(`setting.${open.setting}.name`) })}
              value={valueText(open.setting, next.value)}
              starts={at(next.startsAt)}
              onClose={close}
              onCancel={
                canManage && next.cancellable
                  ? () => setOpen({ kind: 'cancel', setting: open.setting })
                  : null
              }
            />
          ) : null}
          {open?.kind === 'cancel' && chosen !== undefined && next !== null ? (
            <CommissionCancelDialog {...dialog} setting={chosen} next={next} />
          ) : null}
        </>
      }
    >
      <SettingsTable {...table} title={t('commission')} settings={COMMISSION_SECTION} />
      <SettingsTable
        {...table}
        title={t('payouts')}
        about={t('payouts-about')}
        settings={PAYOUT_SETTINGS}
      />
      <SettingsTable {...table} title={t('disputes')} settings={DISPUTES_SECTION} />
      <SettingsSection title={t('other.title')}>
        <div className="overflow-x-auto">
          <table className={CARD_TABLE.table}>
            <caption className="sr-only">{t('other.title')}</caption>
            <thead className={CARD_TABLE.head}>
              <tr>
                {['source', 'now', 'set-in'].map((column) => (
                  <th key={column} scope="col" className={HEAD}>
                    {t(`other.col.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className={CARD_TABLE.body}>
              {sources.map(([id, now, href]) => (
                <tr key={id} className={CARD_TABLE.row}>
                  <td className={`${CARD_TABLE.cell} font-medium text-fg`}>{t(`other.${id}`)}</td>
                  <td className={CARD_TABLE.labelled} data-label={t('other.col.now')}>
                    <span>{now}</span>
                  </td>
                  <td className={CARD_TABLE.labelled} data-label={t('other.col.set-in')}>
                    <Link href={href} className="font-medium text-link underline">
                      {t(`other.${id}-page`)}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SettingsSection>
      <SettingsSection title={t('safety.title')} description={t('safety.about')}>
        <dl className="m-0 grid grid-cols-1 gap-x-4 px-5 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          {limits.map(([id, value]) => (
            <div key={id} className="contents">
              <dt className="pt-2 text-sm text-fg-muted sm:py-2">{t(`safety.${id}`)}</dt>
              <dd className="m-0 pb-2 text-sm sm:py-2">{value}</dd>
            </div>
          ))}
        </dl>
      </SettingsSection>
    </SettingsPage>
  );
}

/** The settings of one section: what is in force, since when, and the change that comes next. */
function SettingsTable({
  title,
  about,
  settings,
  page,
  canManage,
  onOpen,
}: {
  readonly title: string;
  readonly about?: string;
  readonly settings: readonly CommissionSettingCode[];
  readonly page: CommissionPage;
  readonly canManage: boolean;
  readonly onOpen: (open: Open) => void;
}) {
  const t = useTranslations('commission-settings');
  const locale = useLocale();
  const { valueText } = useCommissionWords(page.currency);
  const at = (iso: string) => startInMarket(iso, locale, page.timeZone);
  const rows = page.settings.filter(({ setting }) => settings.includes(setting));
  return (
    <SettingsSection title={title} description={about}>
      <div className="overflow-x-auto">
        <table className={CARD_TABLE.table}>
          <caption className="sr-only">{title}</caption>
          <thead className={CARD_TABLE.head}>
            <tr>
              {['setting', 'in-force', 'since', 'next'].map((column) => (
                <th key={column} scope="col" className={HEAD}>
                  {t(`col.${column}`)}
                </th>
              ))}
              <th scope="col" className={CARD_TABLE.actionsHead}>
                <span className="sr-only">{t('col.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody className={CARD_TABLE.body}>
            {rows.map((row) => {
              const name = t(`setting.${row.setting}.name`);
              const kind = row.next === null ? 'change' : 'view';
              return (
                <tr key={row.setting} className={CARD_TABLE.row}>
                  <td className={CARD_TABLE.cell}>
                    <span className="font-medium text-fg">{name}</span>
                    <p className="m-0 mt-1 max-w-prose text-sm text-fg-muted">
                      {t(`setting.${row.setting}.about`)}
                    </p>
                  </td>
                  <td className={CARD_TABLE.labelled} data-label={t('col.in-force')}>
                    <span>{valueText(row.setting, row.value)}</span>
                  </td>
                  <td className={CARD_TABLE.labelled} data-label={t('col.since')}>
                    <span>{row.since === null ? t('starting') : at(row.since)}</span>
                  </td>
                  <td className={CARD_TABLE.labelled} data-label={t('col.next')}>
                    <span>
                      {row.next === null
                        ? t('no-next')
                        : t('next-from', {
                            value: valueText(row.setting, row.next.value),
                            at: at(row.next.startsAt),
                          })}
                    </span>
                  </td>
                  <td className={CARD_TABLE.actions}>
                    {kind === 'change' && !canManage ? null : (
                      <Button
                        variant="secondary"
                        aria-label={t(`${kind}-label`, { name })}
                        onClick={() => onOpen({ kind, setting: row.setting })}
                      >
                        {t(`${kind}-button`)}
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </SettingsSection>
  );
}
