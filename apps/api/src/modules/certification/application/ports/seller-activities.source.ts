import type { CallContext, Id } from '@mondapac/shared-kernel';

/**
 * The business activities a seller holds, for the types that only some activities can apply for
 * (build brief 1.1b). Read through the `sellers` facade with the caller's context, outside any
 * unit. `null` means it could not be read: a submission is then refused (fail closed).
 */
export interface SellerActivitiesSource {
  activityIdsOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<readonly Id<'BusinessActivity'>[] | null>;
}

export const SELLER_ACTIVITIES_SOURCE = Symbol('CERTIFICATION_SELLER_ACTIVITIES_SOURCE');
