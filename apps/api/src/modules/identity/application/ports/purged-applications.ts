import type { CallContext, Id } from '@mondapac/shared-kernel';

/**
 * Whether `sellers` purged the application of a seller that was never approved (sellers design 8.4). The
 * erasure of its access follows from an event, so for a moment the seller still looks registered here:
 * an invitation or one more application given then would be lost with it.
 *
 * It opens a unit of its own: ask before opening one. Throws when `sellers` cannot answer.
 */
export interface PurgedApplications {
  wasPurged(context: CallContext, sellerId: Id<'Seller'>): Promise<boolean>;
}

export const PURGED_APPLICATIONS = Symbol('PURGED_APPLICATIONS');
