import type { Id } from '@mondapac/shared-kernel';
import { derivedId } from '../../../../platform/hashing/derived-id';

/** The namespace of a tax profile's aggregate id; never changed once events exist. */
const TAX_PROFILE_AGGREGATE_NAMESPACE = 'sellers.seller-tax-profile.aggregate.v1';

/** The aggregate id a tax profile's events carry (see `SellerTaxProfile.pendingEventsOf`). */
export const taxProfileAggregateId = (sellerId: Id<'Seller'>): Id<'SellerTaxProfile'> =>
  derivedId(TAX_PROFILE_AGGREGATE_NAMESPACE, sellerId);
