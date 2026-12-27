import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { RegisterCheck } from '../../domain/register-check';

/** Reads what the register last said about the numbers of approved sellers, in the open unit. */
export interface ApprovedNumberCheckReader {
  /**
   * Per seller with an approved revision that has a number: the latest stored answer about that very
   * number, null when there is none. The number of a draft never counts. Every other seller is absent.
   */
  latestChecks(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, RegisterCheck | null>>;
}

export const APPROVED_NUMBER_CHECK_READER = Symbol('APPROVED_NUMBER_CHECK_READER');
