import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import type { BusinessName } from '../../domain/draft-fields';
import type { SellerKeyDestroyed } from './seller-file-cipher';

/**
 * The keyed hash of a registered name that was shown to the Seller Owner (ADR-0071 decision 3.4): 32
 * bytes under the seller's own key, so it tells nobody the name and ends with the key. It only answers
 * "is this still the name that was shown?".
 */
export interface RegisterNameHasher {
  hash(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    name: BusinessName,
  ): Promise<Result<Uint8Array, SellerKeyDestroyed>>;
}

export const REGISTER_NAME_HASHER = Symbol('REGISTER_NAME_HASHER');
