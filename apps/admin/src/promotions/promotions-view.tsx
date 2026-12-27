'use client';

import { Banner, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { ListPagingMode } from '../shared/paged-list/types.ts';
import {
  PromotionBudgetDialog,
  PromotionBulkPauseDialog,
  PromotionConfirmDialog,
} from './promotion-dialogs.tsx';
import { PromotionsList, type PromotionDialog } from './promotions-list.tsx';
import { PromotionReviewPanel } from './review/review-panel.tsx';
import type { RuleNameGates } from './rule-name-gates.ts';
import type { PromotionCounts } from './types.ts';

/**
 * The Promotions page: the notes above the list (platform promotions run in test mode; how many
 * promotions are near the end of their budget, plan R3) and the list with its dialogs.
 */
export function PromotionsView({
  manager,
  canOpenSellers,
  ruleNames,
  csrfToken,
  paging,
  accountId,
  marketId,
  zone,
}: {
  readonly manager: boolean;
  readonly canOpenSellers: boolean;
  /** Which names of goods and groups the rule in words may read. */
  readonly ruleNames: RuleNameGates;
  readonly csrfToken: string;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly zone: string;
}) {
  const t = useTranslations('promotions');
  const [dialog, setDialog] = useState<PromotionDialog | null>(null);
  const [counts, setCounts] = useState<PromotionCounts | null>(null);
  const [refresh, setRefresh] = useState(0);
  const close = useCallback(() => setDialog(null), []);
  const reload = useCallback(() => setRefresh((value) => value + 1), []);
  const warnings = counts?.budgetWarnings ?? 0;

  return (
    <div className="flex flex-col gap-4">
      {counts?.testMode === true ? <Banner tone="info">{t('test-mode')}</Banner> : null}
      {warnings === 0 ? null : (
        <Banner tone="attention" title={t('budget-warning.title', { count: warnings })}>
          {t('budget-warning.body', { filter: t('list.quick.budget') })}
        </Banner>
      )}
      <PromotionsList
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        zone={zone}
        csrfToken={csrfToken}
        manager={manager}
        canOpenSellers={canOpenSellers}
        onOpen={setDialog}
        onCounts={setCounts}
        refreshKey={refresh}
        dialogs={
          dialog === null || dialog.kind === 'review' ? null : dialog.kind === 'bulk-pause' ? (
            <PromotionBulkPauseDialog
              promotions={dialog.promotions}
              elsewhere={dialog.elsewhere}
              csrfToken={csrfToken}
              onClose={close}
              onFinished={reload}
            />
          ) : dialog.kind === 'budget' ? (
            <PromotionBudgetDialog
              promotion={dialog.promotion}
              csrfToken={csrfToken}
              onClose={close}
              onStale={reload}
              onDone={(waits) => {
                close();
                toast.success(
                  t(waits ? 'done.budget-waits' : 'done.budget', { name: dialog.promotion.name }),
                );
                reload();
              }}
            />
          ) : (
            <PromotionConfirmDialog
              kind={dialog.kind}
              promotion={dialog.promotion}
              csrfToken={csrfToken}
              onClose={close}
              onStale={reload}
              onDone={() => {
                close();
                toast.success(t(`done.${dialog.kind}`, { name: dialog.promotion.name }));
                reload();
              }}
            />
          )
        }
      />
      <PromotionReviewPanel
        reviewId={dialog?.kind === 'review' ? dialog.reviewId : null}
        csrfToken={csrfToken}
        zone={zone}
        gates={{ ...ruleNames, sellers: canOpenSellers }}
        onClose={close}
        onChanged={reload}
      />
    </div>
  );
}
