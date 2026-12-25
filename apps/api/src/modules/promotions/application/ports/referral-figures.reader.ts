import type { MarketContext } from '@mondapac/shared-kernel';
import type {
  DiscountCostRequest,
  ReferralFigures,
} from '../../contracts/promotions-reporting.facade';

/** The reads of the Referrals card (marketing plan PR 3.10): counts in the database, never the rows. */
export interface ReferralFiguresReader {
  /** The friends who joined in the window, and how many of them have a delivered first order. */
  countInvites(
    market: MarketContext,
    window: DiscountCostRequest['window'],
  ): Promise<Pick<ReferralFigures, 'invites' | 'firstOrders'>>;
  /** The store credits of referrals given in the window; one the wallet refused was never given. */
  sumCredits(
    market: MarketContext,
    request: DiscountCostRequest,
  ): Promise<ReferralFigures['credits']>;
  /** What the coupons given for an invite took from the orders paid in the window. */
  inviteCouponUses(
    market: MarketContext,
    request: DiscountCostRequest,
  ): Promise<ReferralFigures['couponUses']>;
  countHeld(market: MarketContext): Promise<number>;
}

export const REFERRAL_FIGURES_READER = Symbol('PROMOTIONS_REFERRAL_FIGURES_READER');
