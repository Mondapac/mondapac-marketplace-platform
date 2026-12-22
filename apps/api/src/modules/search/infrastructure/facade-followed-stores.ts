import { Logger } from '@nestjs/common';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { EngagementFacade } from '../../engagement';
import type { FollowedStores } from '../application/ports/followed-stores';

/** Engagement takes at most 100 seller ids per call. */
const SELLER_BATCH = 100;

/**
 * {@link FollowedStores} over engagement's `followedAmong`, called with the customer's own context
 * unchanged, so engagement checks again that the account is the caller's. Any refusal or fault is
 * `null`, logged as a code or an error name only: never the account or a follow.
 */
export class FacadeFollowedStores implements FollowedStores {
  readonly #logger = new Logger('FacadeFollowedStores');

  constructor(private readonly engagement: EngagementFacade) {}

  async followedAmong(
    context: CallContext,
    accountId: Id<'Account'>,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlySet<Id<'Seller'>> | null> {
    const followed = new Set<Id<'Seller'>>();
    try {
      for (let at = 0; at < sellerIds.length; at += SELLER_BATCH) {
        const answer = await this.engagement.followedAmong(
          context,
          accountId,
          sellerIds.slice(at, at + SELLER_BATCH),
        );
        if (!answer.ok) return this.#refused(context, answer.error.code);
        for (const sellerId of answer.value) followed.add(sellerId);
      }
    } catch (error) {
      return this.#refused(context, error instanceof Error ? error.name : 'unknown');
    }
    return followed;
  }

  #refused(context: CallContext, code: string): null {
    this.#logger.warn({
      msg: 'search.followed-stores-refused',
      code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return null;
  }
}
