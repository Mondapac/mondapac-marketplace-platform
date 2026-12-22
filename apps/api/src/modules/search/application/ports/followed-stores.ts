import type { CallContext, Id } from '@mondapac/shared-kernel';

/** Which stores a signed-in customer follows, through engagement's contract. */
export interface FollowedStores {
  /**
   * Those of `sellerIds` (any number) the calling customer's own account follows. `null` when
   * engagement refuses or cannot answer; nothing is guessed.
   */
  followedAmong(
    context: CallContext,
    accountId: Id<'Account'>,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlySet<Id<'Seller'>> | null>;
}

export const FOLLOWED_STORES = Symbol('FOLLOWED_STORES');
