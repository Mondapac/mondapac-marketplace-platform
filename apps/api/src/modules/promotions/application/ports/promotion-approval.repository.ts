import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PromotionApprovalRecord } from '../../domain/person-worth';

/**
 * The times a promotion waited for a second admin (`promotions.promotion_approvals`). Everything
 * here is called with the row of the promotion locked, so a promotion has one waiting entry at most.
 */
export interface PromotionApprovalRepository {
  /**
   * Makes the unit wait for any other one that counts what the same admin's promotions give, until
   * that one ends. Always after the row of the promotion.
   */
  lockMaker(market: MarketContext, madeBy: Id<'Account'>, now: Temporal.Instant): Promise<void>;
  /** Closes the entry that waits, if there is one: the promotion was changed. */
  replaceOpen(
    market: MarketContext,
    promotionId: Id<'Promotion'>,
    now: Temporal.Instant,
  ): Promise<void>;
  /** Stores a waiting entry; the one before must be closed. */
  insert(market: MarketContext, entry: PromotionApprovalRecord): Promise<void>;
  find(market: MarketContext, id: Id<'PromotionApproval'>): Promise<PromotionApprovalRecord | null>;
  openOf(
    market: MarketContext,
    promotionId: Id<'Promotion'>,
  ): Promise<PromotionApprovalRecord | null>;
  /** Everybody who asked since the promotion was approved last: none of them is a second admin. */
  requestersSinceApproval(
    market: MarketContext,
    promotionId: Id<'Promotion'>,
  ): Promise<readonly Id<'Account'>[]>;
  decide(
    market: MarketContext,
    id: Id<'PromotionApproval'>,
    status: 'APPROVED' | 'DECLINED',
    by: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<void>;
}

export const PROMOTION_APPROVAL_REPOSITORY = Symbol('PROMOTIONS_PROMOTION_APPROVAL_REPOSITORY');
