'use client';

import { Banner, LinkButton, PageHeader, Tabs, tabIdOf } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { numberFormat } from '../shared/intl.ts';
import type { ListPagingMode } from '../shared/paged-list/types.ts';
import { SellerReferralList } from './referral-list.tsx';
import { SellerReferralPanel } from './referral-panel.tsx';
import { SellerTermsView } from './terms-view.tsx';
import {
  SELLER_REFERRAL_HREF,
  SELLER_REFERRAL_LIST_PATH,
  SELLER_REFERRAL_TABS,
  type SellerProgram,
  type SellerReferralCounts,
  type SellerReferralRow,
  type SellerReferralTab,
} from './types.ts';

const PANEL_ID = 'seller-referral-panel';

/**
 * Marketing › Seller referral: what a shop gets for inviting a shop, with its cost check, every
 * referral, and the ones that wait for a person.
 */
export function SellerReferralView({
  initialTab,
  program,
  manager,
  canOpenSellers,
  shop,
  csrfToken,
  paging,
  accountId,
  marketId,
  zone,
}: {
  readonly initialTab: SellerReferralTab;
  readonly program: SellerProgram;
  /** What the admin may do here; the API decides on every call. */
  readonly manager: boolean;
  readonly canOpenSellers: boolean;
  /** The lists show the referrals of one shop only. */
  readonly shop: string | null;
  readonly csrfToken: string;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly zone: string;
}) {
  const t = useTranslations('seller-referral');
  const locale = useLocale();
  const [tab, setTab] = useState<SellerReferralTab>(initialTab);
  const [counts, setCounts] = useState<SellerReferralCounts | null>(null);
  const [opened, setOpened] = useState<SellerReferralRow | null>(null);
  const [refresh, setRefresh] = useState(0);
  const reload = useCallback(() => setRefresh((value) => value + 1), []);

  // The numbers on the page tabs.
  useEffect(() => {
    let live = true;
    void callApi<{ readonly counts: SellerReferralCounts }>(
      'GET',
      `${SELLER_REFERRAL_LIST_PATH}/counts`,
    ).then((result) => {
      if (live && result.ok) setCounts(result.body.counts);
    });
    return () => {
      live = false;
    };
  }, [refresh]);

  const select = (next: string) => {
    const chosen = SELLER_REFERRAL_TABS.find((one) => one === next) ?? 'rewards';
    setTab(chosen);
    const url = new URL(window.location.href);
    if (chosen === 'rewards') url.searchParams.delete('tab');
    else url.searchParams.set('tab', chosen);
    window.history.replaceState(null, '', url);
  };
  const label = (one: SellerReferralTab): string => {
    const count = one === 'review' ? counts?.['review'] : one === 'referrals' ? counts?.['all'] : 0;
    return count
      ? t('tab-count', { tab: t(`tab.${one}`), count: numberFormat(locale, {}).format(count) })
      : t(`tab.${one}`);
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('title')} />
      <Tabs
        label={t('tabs')}
        items={SELLER_REFERRAL_TABS.map((id) => ({ id, label: label(id), help: t(`tab.${id}`) }))}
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
        {/* Stays while a list is open, so a draft of the terms is not lost. */}
        <div hidden={tab !== 'rewards'}>
          <SellerTermsView initial={program} manager={manager} csrfToken={csrfToken} zone={zone} />
        </div>
        {tab === 'rewards' ? null : (
          <>
            {shop === null ? null : (
              <Banner tone="info">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span>{t('one-shop')}</span>
                  <LinkButton variant="secondary" href={`${SELLER_REFERRAL_HREF}?tab=${tab}`}>
                    {t('all-shops')}
                  </LinkButton>
                </div>
              </Banner>
            )}
            <SellerReferralList
              key={tab}
              queue={tab === 'review'}
              paging={paging}
              accountId={accountId}
              marketId={marketId}
              zone={zone}
              csrfToken={csrfToken}
              manager={manager}
              canOpenSellers={canOpenSellers}
              shop={shop}
              onOpen={setOpened}
              refreshKey={refresh}
            />
          </>
        )}
      </div>
      {opened === null ? null : (
        <SellerReferralPanel
          key={opened.id}
          initial={opened}
          program={program}
          csrfToken={csrfToken}
          zone={zone}
          manager={manager}
          canOpenSellers={canOpenSellers}
          onClose={() => setOpened(null)}
          onChanged={reload}
        />
      )}
    </div>
  );
}
