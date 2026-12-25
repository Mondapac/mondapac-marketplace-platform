'use client';

import { Tabs } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { RuleNameGates } from '../promotions/rule-name-gates.ts';
import { PromotionReviews } from '../promotions/review/reviews-view.tsx';
import type { ListPagingMode } from '../shared/paged-list/types.ts';
import { OffersList, RevisionsList } from './review-lists.tsx';
import { queueHref, type QueueTab } from './review-queue-params.ts';
import type { QueuePage } from './types.ts';

type Totals = QueuePage<unknown>['totals'];

/**
 * The review queue (panels IA 3.1): a tab for pending product revisions and one for Offers waiting
 * for their first publication, each a super list and each with its whole-queue count (the counts
 * come with the list's own answer, so a tab shows its count once its list has been read); and a
 * tab for the promotions sellers made (marketing plan PR 0.5), while promotions are on. An admin
 * sees the tabs their keys open.
 */
export function ReviewQueueView({
  tab,
  paging,
  accountId,
  marketId,
  csrfToken,
  zone,
  products,
  promotions,
  canOpenSellers,
  ruleNames,
}: {
  /** One of the tabs the admin may open. */
  readonly tab: QueueTab;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly csrfToken: string;
  /** The IANA zone of the queue's times (ADR-0005). */
  readonly zone: string;
  /** Holds `catalog.product.view`: the revisions and the Offers. */
  readonly products: boolean;
  /** The open entries of the promotions queue; null: no such tab for this admin or this Market. */
  readonly promotions: { readonly open: number | null } | null;
  readonly canOpenSellers: boolean;
  /** Which names of goods and groups the rule in words may read. */
  readonly ruleNames: RuleNameGates;
}) {
  const t = useTranslations('catalog.queue');
  const [totals, setTotals] = useState<Totals | null>(null);
  const [openPromotions, setOpenPromotions] = useState(promotions?.open ?? null);
  const tabs: readonly QueueTab[] = [
    ...(products ? (['revision', 'offer'] as const) : []),
    ...(promotions === null ? [] : (['promotion'] as const)),
  ];
  const items = tabs.map((id) => {
    const count =
      id === 'promotion'
        ? (openPromotions ?? undefined)
        : totals?.[id === 'offer' ? 'offer-first-publication' : 'product-revision'];
    return {
      id,
      label: count === undefined ? t(`tab.${id}`) : t('tab-count', { tab: t(`tab.${id}`), count }),
      href: queueHref(id),
    };
  });
  return (
    <div className="flex flex-col gap-4">
      <Tabs label={t('tabs')} activeId={tab} items={items} />
      {tab === 'promotion' ? (
        <PromotionReviews
          paging={paging}
          accountId={accountId}
          marketId={marketId}
          csrfToken={csrfToken}
          zone={zone}
          gates={{ ...ruleNames, sellers: canOpenSellers }}
          onOpenCount={setOpenPromotions}
        />
      ) : tab === 'revision' ? (
        <RevisionsList
          paging={paging}
          accountId={accountId}
          marketId={marketId}
          csrfToken={csrfToken}
          zone={zone}
          onTotals={setTotals}
        />
      ) : (
        <OffersList
          paging={paging}
          accountId={accountId}
          marketId={marketId}
          csrfToken={csrfToken}
          zone={zone}
          onTotals={setTotals}
        />
      )}
    </div>
  );
}
