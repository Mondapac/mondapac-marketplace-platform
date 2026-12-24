'use client';

import { Banner, toast, type ListPagingMode } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { DiscountBulkPauseDialog, DiscountConfirmDialog } from './discount-dialogs.tsx';
import { DiscountsList, type DiscountDialog } from './discounts-list.tsx';
import { NewDiscount } from './form/new-discount.tsx';
import type { DiscountCounts } from './types.ts';

/** The Discounts page: how many run out of budget, and the list with its dialogs. */
export function DiscountsView({
  csrfToken,
  paging,
  accountId,
  marketId,
  timeZone,
}: {
  readonly csrfToken: string;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly timeZone: string | null;
}) {
  const t = useTranslations('discounts');
  const [dialog, setDialog] = useState<DiscountDialog | null>(null);
  const [counts, setCounts] = useState<DiscountCounts | null>(null);
  const [refresh, setRefresh] = useState(0);
  // Kept between renders: a new element would be a new list configuration.
  const emptyAction = useMemo(() => <NewDiscount />, []);
  const close = () => setDialog(null);
  const reload = () => setRefresh((value) => value + 1);
  const warnings = counts?.budgetWarnings ?? 0;

  return (
    <div className="flex flex-col gap-4">
      {warnings === 0 ? null : (
        <Banner tone="attention" title={t('budget-warning.title', { count: warnings })}>
          {t('budget-warning.body', { filter: t('list.quick.budget') })}
        </Banner>
      )}
      <DiscountsList
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        timeZone={timeZone}
        csrfToken={csrfToken}
        emptyAction={emptyAction}
        onOpen={setDialog}
        onCounts={setCounts}
        refreshKey={refresh}
        dialogs={
          dialog === null ? null : dialog.kind === 'bulk-pause' ? (
            <DiscountBulkPauseDialog
              discounts={dialog.discounts}
              elsewhere={dialog.elsewhere}
              csrfToken={csrfToken}
              onClose={close}
              onFinished={reload}
            />
          ) : (
            <DiscountConfirmDialog
              kind={dialog.kind}
              discount={dialog.discount}
              csrfToken={csrfToken}
              onClose={close}
              onStale={reload}
              onDone={() => {
                close();
                toast.success(t(`done.${dialog.kind}`, { name: dialog.discount.name }));
                reload();
              }}
            />
          )
        }
      />
    </div>
  );
}
