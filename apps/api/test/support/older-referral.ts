import type { Id, Temporal } from '@mondapac/shared-kernel';
import { parseDraft, type PromotionRecord } from '../../src/modules/promotions/domain/promotion';

/**
 * A REFERRAL promotion as the general form made it before the published program (marketing PR 3.3).
 * Only the page of the program makes one now, but the older ones keep paying.
 */
export function olderReferralPromotion(
  body: Record<string, unknown>,
  row: {
    readonly id: Id<'Promotion'>;
    readonly currency: string;
    readonly createdByAccountId: Id<'Account'>;
    readonly createdAt: Temporal.Instant;
  },
): PromotionRecord {
  const parsed = parseDraft(body);
  if (!parsed.ok) throw new Error(`draft: ${JSON.stringify(parsed.error)}`);
  return {
    ...parsed.value,
    ...row,
    hours: null,
    status: 'ACTIVE',
    ownerSellerId: null,
    priorApproved: true,
    pausedBy: null,
    updatedAt: row.createdAt,
  };
}
