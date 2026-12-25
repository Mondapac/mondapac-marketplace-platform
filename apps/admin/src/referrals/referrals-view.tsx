'use client';

import { Banner, LinkButton, PageHeader, Spinner, Tabs, tabIdOf, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { useCouponCommand } from '../coupons/coupon-commands.ts';
import { numberFormat } from '../shared/intl.ts';
import type { ListPagingMode } from '../shared/paged-list/types.ts';
import { ProgramView } from './program-view.tsx';
import { ReferralPanel } from './referral-panel.tsx';
import { ReferralsList } from './referrals-list.tsx';
import {
  BUYER_REFERRAL_HREF,
  REFERRALS_PATH,
  REFERRAL_TABS,
  type Program,
  type ReferralCounts,
  type ReferralRow,
  type ReferralTab,
} from './types.ts';

const PANEL_ID = 'buyer-referral-panel';

/** What the admin may do here; the API decides on every call. */
export interface ReferralGates {
  readonly publisher: boolean;
  readonly decider: boolean;
  readonly customers: boolean;
  readonly orders: boolean;
}

/**
 * Marketing › Buyer referral: the reward with its cost check, every referral, and the ones that
 * wait for a person.
 */
export function ReferralsView({
  initialTab,
  program,
  gates,
  customer,
  csrfToken,
  paging,
  accountId,
  marketId,
  zone,
}: {
  readonly initialTab: ReferralTab;
  readonly program: Program;
  readonly gates: ReferralGates;
  /** The lists show the referrals of one customer only. */
  readonly customer: string | null;
  readonly csrfToken: string;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly zone: string;
}) {
  const t = useTranslations('buyer-referral');
  const locale = useLocale();
  const command = useCouponCommand(csrfToken);
  const [tab, setTab] = useState<ReferralTab>(initialTab);
  const [counts, setCounts] = useState<ReferralCounts | null>(null);
  const [opened, setOpened] = useState<ReferralRow | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [comparing, setComparing] = useState<{
    readonly at: number;
    readonly count: number;
  } | null>(null);
  const reload = useCallback(() => setRefresh((value) => value + 1), []);

  // The numbers on the page tabs; the lists bring newer ones.
  useEffect(() => {
    let live = true;
    void callApi<{ readonly counts: ReferralCounts }>('GET', `${REFERRALS_PATH}/counts`).then(
      (result) => {
        if (live && result.ok) setCounts(result.body.counts);
      },
    );
    return () => {
      live = false;
    };
  }, [refresh]);

  const select = (next: string) => {
    const chosen = REFERRAL_TABS.find((one) => one === next) ?? 'rewards';
    setTab(chosen);
    const url = new URL(window.location.href);
    if (chosen === 'rewards') url.searchParams.delete('tab');
    else url.searchParams.set('tab', chosen);
    window.history.replaceState(null, '', url);
  };
  const label = (one: ReferralTab): string => {
    const count = one === 'review' ? counts?.['review'] : one === 'referrals' ? counts?.['all'] : 0;
    return count
      ? t('tab-count', { tab: t(`tab.${one}`), count: numberFormat(locale, {}).format(count) })
      : t(`tab.${one}`);
  };
  const compare = async (rows: readonly ReferralRow[]) => {
    if (comparing !== null) return;
    let asked = 0;
    for (const [at, row] of rows.entries()) {
      setComparing({ at: at + 1, count: rows.length });
      const answer = await command.run(`${REFERRALS_PATH}/${encodeURIComponent(row.id)}/check`, {});
      if (answer.kind === 'silent') {
        setComparing(null);
        return;
      }
      if (answer.kind === 'done') asked += 1;
    }
    setComparing(null);
    if (asked === rows.length) toast.success(t('compare.done', { count: asked }));
    else toast.error(t('compare.partly', { done: asked, failed: rows.length - asked }));
    reload();
  };

  const lists =
    tab === 'rewards' ? null : (
      <>
        {customer === null ? null : (
          <Banner tone="info">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>{t('one-customer')}</span>
              <LinkButton variant="secondary" href={`${BUYER_REFERRAL_HREF}?tab=${tab}`}>
                {t('all-customers')}
              </LinkButton>
            </div>
          </Banner>
        )}
        {comparing === null ? null : (
          <p role="status" className="inline-flex items-center gap-2 text-sm text-fg-muted">
            <Spinner />
            {t('compare.progress', comparing)}
          </p>
        )}
        <ReferralsList
          key={tab}
          queue={tab === 'review'}
          currency={program.currency}
          paging={paging}
          accountId={accountId}
          marketId={marketId}
          zone={zone}
          csrfToken={csrfToken}
          decider={gates.decider}
          canOpenCustomers={gates.customers}
          canOpenOrders={gates.orders}
          customer={customer}
          onOpen={setOpened}
          onCompare={(rows) => void compare(rows)}
          refreshKey={refresh}
        />
      </>
    );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('title')} />
      <Tabs
        label={t('tabs')}
        items={REFERRAL_TABS.map((id) => ({ id, label: label(id), help: t(`tab.${id}`) }))}
        activeId={tab}
        onSelect={select}
        panelId={PANEL_ID}
      />
      <div
        id={PANEL_ID}
        role="tabpanel"
        aria-labelledby={tabIdOf(PANEL_ID, tab)}
        className="flex flex-col gap-4"
      >
        {/* Stays while a list is open, so a draft of the reward is not lost. */}
        <div hidden={tab !== 'rewards'}>
          <ProgramView
            initial={program}
            publisher={gates.publisher}
            csrfToken={csrfToken}
            zone={zone}
          />
        </div>
        {lists}
      </div>
      {opened === null ? null : (
        <ReferralPanel
          key={opened.id}
          initial={opened}
          currency={program.currency}
          csrfToken={csrfToken}
          zone={zone}
          gates={gates}
          onClose={() => setOpened(null)}
          onChanged={reload}
        />
      )}
    </div>
  );
}
