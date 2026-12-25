import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { ReferralMatches } from '../../domain/credit';

export const NOTHING_READ: ReferralMatches = Object.freeze({
  address: 'unread',
  phone: 'unread',
  card: 'unread',
});

/**
 * The abuse check of a referral (R16): whether the new customer shares a delivery address, a phone
 * or a card with another account. `ordering` compares the first two and `payments` the card. Never
 * throws: what could not be compared is `unread`.
 */
export interface ReferralSignals {
  compare(
    context: CallContext,
    request: {
      /** Whose paid orders the order is compared with: the referrer, or another friend of theirs. */
      readonly otherAccountId: Id<'Account'>;
      /** The new customer's qualifying order. */
      readonly orderId: Id<'Order'>;
    },
  ): Promise<ReferralMatches>;
}

export const REFERRAL_SIGNALS = Symbol('PROMOTIONS_REFERRAL_SIGNALS');
