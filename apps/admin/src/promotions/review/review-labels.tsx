'use client';

import { Badge, type BadgeTone } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import type { PromotionStatus } from '../types.ts';
import type { ReviewReason, ReviewStatus } from './types.ts';

const REASON_TONE: Readonly<Record<ReviewReason, BadgeTone>> = {
  NEW_SELLER: 'attention',
  HIGH_DISCOUNT: 'attention',
  POST_REVIEW: 'neutral',
};
const STATUS_TONE: Readonly<Record<ReviewStatus, BadgeTone>> = {
  OPEN: 'attention',
  APPROVED: 'success',
  REJECTED: 'critical',
};

/** Why an entry is in the queue and, under it, whether buyers get the discount meanwhile. */
export function ReviewReasonLabel({
  reason,
  status,
}: {
  readonly reason: ReviewReason;
  readonly status: PromotionStatus;
}) {
  const t = useTranslations('promotions');
  const known = status === 'PENDING_APPROVAL' || status === 'ACTIVE' || status === 'SCHEDULED';
  return (
    <span className="flex flex-col items-start gap-0.5">
      <Badge tone={REASON_TONE[reason]}>{t(`review.reason.${reason}`)}</Badge>
      <span className="text-sm text-fg-muted">
        {known ? t(`review.live.${status}`) : t(`status.${status}`)}
      </span>
    </span>
  );
}

export function ReviewStatusBadge({ status }: { readonly status: ReviewStatus }) {
  const t = useTranslations('promotions.review.status');
  return <Badge tone={STATUS_TONE[status]}>{t(status)}</Badge>;
}

/** The words of a rejection reason; an unknown one (a newer API) reads as "Other". */
export function useRejectionLabel(): (reason: string) => string {
  const t = useTranslations('promotions.review.rejection');
  return useCallback((reason) => t(t.has(reason) ? reason : 'OTHER'), [t]);
}
