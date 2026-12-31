'use client';

import { Banner, Button, Card, PageHeader } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { useInstant } from '../shared/panel-zone.tsx';
import { known } from '../sellers/format.ts';
import { ChangeReport } from './change-report.tsx';
import { CloseAccount } from './close-account.tsx';
import { AccountStatusBadge } from './status-badge.tsx';
import { canCheck, canRemind, useAccountFollowUp } from './follow-up.ts';
import { CHANGE_KINDS, type AccountsAccess, type ConnectedAccountDetail } from './types.ts';

/**
 * One seller account with its change history. Check now reads it at Stripe again and shows the
 * answer; Remind seller sends the store owner the one reminder of the day.
 */
export function AccountDetail({
  account: loaded,
  csrfToken,
  access,
}: {
  readonly account: ConnectedAccountDetail;
  readonly csrfToken: string;
  readonly access: AccountsAccess;
}) {
  const [account, setAccount] = useState(loaded);
  const [running, setRunning] = useState<'check' | 'remind' | null>(null);
  const followUp = useAccountFollowUp(csrfToken);
  const t = useTranslations('payments.accounts');
  const instant = useInstant();
  const state = useRef<HTMLDivElement>(null);
  const reported = account.changes.some(
    ({ report }) => report !== null && report.state !== 'settled',
  );
  const closed = account.closedAt !== null;
  // Settling a report leaves the hold in Payouts for an admin to release.
  const settled = account.changes.some(({ report }) => report?.state === 'settled');
  const rows: readonly { readonly label: string; readonly value: string }[] = [
    // What Stripe still wants says nothing about an account that is gone.
    ...(closed
      ? []
      : [
          { label: t('col.ready'), value: t(account.ready ? 'yes' : 'no') },
          { label: t('col.requirements'), value: String(account.requirementsDue) },
          { label: t('field.past-due'), value: t(account.requirementsPastDue ? 'yes' : 'no') },
          { label: t('col.cooling-off'), value: instant(account.coolingOffUntil) },
          { label: t('col.paused'), value: t(account.payoutsPaused ? 'yes' : 'no') },
        ]),
    { label: t('col.last-read'), value: instant(account.lastReadAt) },
    { label: t('field.created'), value: instant(account.createdAt) },
    ...(account.accountNumber > 1
      ? [{ label: t('field.number'), value: String(account.accountNumber) }]
      : []),
  ];
  const seller = encodeURIComponent(account.sellerId);
  const links = [
    ...(access.sellers ? [{ href: `/sellers/${seller}`, label: t('detail.open-seller') }] : []),
    ...(access.payouts
      ? [{ href: `/payouts?sellerId=${seller}&status=all`, label: t('detail.payouts') }]
      : []),
    ...(access.heldMoney
      ? [{ href: `/held-money?sellerId=${seller}`, label: t('detail.held-money') }]
      : []),
  ];
  const store = account.sellerName?.trim() || t('unnamed');
  /** The button that was used goes away with the account: the focus goes to its state. */
  function focusState() {
    setTimeout(() => state.current?.focus(), 0);
  }
  async function check() {
    setRunning('check');
    const read = await followUp.check(account.sellerId, store);
    if (read !== null) setAccount(read);
    setRunning(null);
    if (read !== null && read.closedAt !== null) focusState();
  }
  async function remind() {
    setRunning('remind');
    await followUp.remind(account.sellerId, store);
    setRunning(null);
  }
  return (
    <div className="flex flex-col gap-4">
      <a
        className="inline-flex min-h-12 items-center self-start font-medium text-link underline"
        href="/payout-accounts"
      >
        {t('detail.back')}
      </a>
      <div>
        <PageHeader
          title={store}
          actions={
            access.followUp ? (
              <>
                {canRemind(account) ? (
                  <Button
                    variant="secondary"
                    loading={running === 'remind'}
                    disabled={running === 'check'}
                    onClick={() => void remind()}
                  >
                    {t('detail.remind')}
                  </Button>
                ) : null}
                {canCheck(account) && !closed ? (
                  <Button
                    variant="secondary"
                    loading={running === 'check'}
                    disabled={running === 'remind'}
                    onClick={() => void check()}
                  >
                    {t('detail.check')}
                  </Button>
                ) : null}
              </>
            ) : undefined
          }
        />
        <p className="mt-1 text-sm text-fg-muted wrap-anywhere">{account.sellerId}</p>
        {links.length === 0 ? null : (
          <nav aria-label={t('detail.links')} className="mt-2 flex flex-wrap gap-x-6">
            {links.map((link) => (
              <a
                key={link.href}
                className="inline-flex min-h-12 items-center font-medium text-link underline"
                href={link.href}
              >
                {link.label}
              </a>
            ))}
          </nav>
        )}
      </div>
      <Card title={t('detail.title')}>
        <div ref={state} tabIndex={-1} className="self-start">
          <AccountStatusBadge status={account.status} closed={closed} />
        </div>
        {closed ? (
          <Banner
            tone={reported ? 'critical' : 'info'}
            title={t(reported ? 'close.closed.reported' : 'close.closed.title', {
              date: instant(account.closedAt),
            })}
          >
            {t(`close.closed.${reported ? 'settle-first' : settled ? 'body-settled' : 'body'}`)}
          </Banner>
        ) : null}
        {account.requirementsPastDue && !closed ? (
          <Banner tone="critical" title={t('detail.past-due-title')}>
            {t('detail.past-due')}
          </Banner>
        ) : null}
        {reported && !closed ? (
          <Banner tone="critical" title={t('report.banner.title')}>
            {t('report.banner.body')}
          </Banner>
        ) : null}
        <dl className="flex flex-col gap-3 sm:grid sm:grid-cols-[max-content_1fr] sm:gap-x-6">
          {rows.map((row) => (
            <div key={row.label} className="flex flex-col sm:contents">
              <dt className="text-fg-muted">{row.label}</dt>
              <dd className="font-medium">{row.value}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <Card title={t('detail.changes')}>
        {account.changes.length === 0 ? (
          <p className="text-fg-muted">{t('detail.no-changes')}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line-row">
            {account.changes.map((change) => (
              <li
                key={change.id}
                className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0 sm:grid sm:grid-cols-[minmax(0,var(--mp-size-data-label))_minmax(0,1fr)] sm:gap-x-6"
              >
                <span className="text-fg-muted">{instant(change.detectedAt)}</span>
                <div className="flex flex-col gap-2">
                  <span className="font-medium">
                    {t(`change.${known(change.kind, CHANGE_KINDS)}`)}
                  </span>
                  <ChangeReport
                    account={account}
                    change={change}
                    store={store}
                    csrfToken={csrfToken}
                    canManage={access.reports}
                    onAccount={setAccount}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {access.close && account.closable ? (
        <CloseAccount
          account={account}
          store={store}
          csrfToken={csrfToken}
          onAccount={(closed) => {
            setAccount(closed);
            focusState();
          }}
        />
      ) : null}
    </div>
  );
}
