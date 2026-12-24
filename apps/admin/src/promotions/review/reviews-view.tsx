'use client';

import { useCallback, useState } from 'react';
import { callApi } from '../../api/client.ts';
import type { ListPagingMode } from '../../shared/paged-list/types.ts';
import { BulkApproveDialog } from './review-dialogs.tsx';
import { PromotionReviewPanel, type ReviewPanelGates } from './review-panel.tsx';
import { PromotionReviewsList } from './reviews-list.tsx';
import { REVIEWS_COUNT_PATH, targetOf, type ReviewRow } from './types.ts';

/** The Promotions tab of the review queue: the list, its review panel and the bulk Approve. */
export function PromotionReviews({
  paging,
  accountId,
  marketId,
  csrfToken,
  zone,
  gates,
  onOpenCount,
}: {
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly csrfToken: string;
  readonly zone: string;
  readonly gates: ReviewPanelGates;
  /** How many entries of the whole queue are open now, read again after a decision. */
  readonly onOpenCount: (open: number) => void;
}) {
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [bulk, setBulk] = useState<{
    readonly rows: readonly ReviewRow[];
    readonly elsewhere: number;
  } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const changed = useCallback(() => {
    setRefresh((value) => value + 1);
    void callApi<{ readonly open: number }>('GET', REVIEWS_COUNT_PATH).then((result) => {
      if (result.ok) onOpenCount(result.body.open);
    });
  }, [onOpenCount]);
  const approveTicked = useCallback(
    (rows: readonly ReviewRow[], elsewhere: number) => setBulk({ rows, elsewhere }),
    [],
  );
  const close = useCallback(() => setReviewId(null), []);
  const waiting = (bulk?.rows ?? []).filter((row) => row.review.status === 'OPEN');
  return (
    <>
      <PromotionReviewsList
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        zone={zone}
        csrfToken={csrfToken}
        canOpenSellers={gates.sellers}
        onOpen={setReviewId}
        onBulkApprove={approveTicked}
        refreshKey={refresh}
        dialogs={
          bulk === null ? null : (
            <BulkApproveDialog
              targets={waiting.map(targetOf)}
              leftOut={bulk.rows.length - waiting.length}
              elsewhere={bulk.elsewhere}
              csrfToken={csrfToken}
              onClose={() => setBulk(null)}
              onFinished={changed}
            />
          )
        }
      />
      <PromotionReviewPanel
        reviewId={reviewId}
        csrfToken={csrfToken}
        zone={zone}
        gates={gates}
        onClose={close}
        onChanged={changed}
      />
    </>
  );
}
