import type { CallContext, Id } from '@mondapac/shared-kernel';

/**
 * A seller's background removal (photo studio phase 2d), from its membership entitlement
 * `catalog.photo-studio`: `automatic` every new photo, `manual` only the photos the seller asks for,
 * `off` none; at most `cutoutsPerMonth` photos a calendar month of the Market.
 */
export interface SellerCutoutGrant {
  readonly cutoutMode: 'automatic' | 'manual' | 'off';
  readonly cutoutsPerMonth: number;
}

/**
 * What the photo worker asks memberships about a seller (ADR-0008: through its facade only). Read on
 * each photo, as the system actor. Null when it cannot be read: no background removal (fail
 * closed).
 */
export interface PhotoStudioEntitlements {
  ofSeller(context: CallContext, sellerId: Id<'Seller'>): Promise<SellerCutoutGrant | null>;
  /**
   * The calling seller account's own seller's background removal (the seller panel's quota and
   * Remove background; phase 2d). Null when it cannot be read or the caller is no seller.
   */
  ofOwnSeller(context: CallContext): Promise<SellerCutoutGrant | null>;
}

export const PHOTO_STUDIO_ENTITLEMENTS = Symbol('PHOTO_STUDIO_ENTITLEMENTS');
