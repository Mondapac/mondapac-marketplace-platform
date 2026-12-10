import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { MembershipsFacade } from '../../memberships';
import type {
  PhotoStudioEntitlements,
  SellerCutoutGrant,
} from '../application/ports/photo-studio-entitlements';

/**
 * {@link PhotoStudioEntitlements} on the memberships module's single entitlement answer
 * (`sellerEntitlements` for the system actor, `ownEntitlements` for the seller's own panel; read on
 * each call, fail closed). Its `photoStudio`
 * is already ordered: an open override of the seller, else the plan's row, else the plan's default.
 * A missing answer or a throw is null: no background removal.
 */
export class MembershipsPhotoStudioEntitlements implements PhotoStudioEntitlements {
  constructor(private readonly memberships: MembershipsFacade) {}

  async ofSeller(context: CallContext, sellerId: Id<'Seller'>): Promise<SellerCutoutGrant | null> {
    try {
      const grant = (await this.memberships.sellerEntitlements(context, sellerId)).photoStudio;
      if (grant === null) return null;
      return { cutoutMode: grant.value.cutoutMode, cutoutsPerMonth: grant.value.cutoutsPerMonth };
    } catch {
      return null;
    }
  }

  async ofOwnSeller(context: CallContext): Promise<SellerCutoutGrant | null> {
    try {
      const grant = (await this.memberships.ownEntitlements(context))?.photoStudio ?? null;
      if (grant === null) return null;
      return { cutoutMode: grant.value.cutoutMode, cutoutsPerMonth: grant.value.cutoutsPerMonth };
    } catch {
      return null;
    }
  }
}
