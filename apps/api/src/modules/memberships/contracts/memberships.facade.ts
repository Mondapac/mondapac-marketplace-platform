import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { AssistantSellerEntitlement, PhotoStudioEntitlement } from '../domain/entitlements';
import { DEFAULT_SELLER_PLAN, type SellerPlanCode } from '../domain/plans';

/** Where a seller's entitlement comes from: its plan, or an admin override until `endsAt`. */
export type EntitlementSource =
  { readonly kind: 'plan' } | { readonly kind: 'override'; readonly endsAt: Temporal.Instant };

/** An entitlement the seller has now, with its limits. */
export interface EntitlementGrant<V> {
  readonly value: V;
  readonly source: EntitlementSource;
}

/**
 * The single answer to "what is this seller entitled to" (membership plan section 9 row M1). Every
 * module that gates on a membership asks this, never a plan code. `assistantSeller` is null when
 * the seller has no `assistant.seller` entitlement, or one with `enabled: false`. `photoStudio` is
 * the seller's background removal (`catalog.photo-studio`): an override, else the plan's row, else
 * the plan's default; null only when it cannot be read (fail closed: no background removal).
 */
export interface SellerEntitlements {
  readonly sellerId: Id<'Seller'>;
  readonly plan: SellerPlanCode;
  readonly assistantSeller: EntitlementGrant<AssistantSellerEntitlement> | null;
  readonly photoStudio: EntitlementGrant<PhotoStudioEntitlement> | null;
}

/**
 * What other modules may ask memberships (ADR-0008). The answer is read on each call (no cache), so
 * a change by an admin applies to the next request. Fails closed: a store that cannot be read, a
 * refused caller or a seller id of another Market answers the default plan and no entitlement,
 * never an error. Not exposed over HTTP.
 */
export interface MembershipsFacade {
  /**
   * The entitlements of the calling seller account's own seller (`own-resources`, also while the
   * seller is not approved). Any other caller gets the empty answer.
   */
  ownEntitlements(context: CallContext): Promise<SellerEntitlements | null>;
  /** The entitlements of a seller, for the system actor (a job; the seller from its aggregate). */
  sellerEntitlements(context: CallContext, sellerId: Id<'Seller'>): Promise<SellerEntitlements>;
}

/** The default plan and no entitlement: the answer whenever anything fails (fail closed). */
export const emptyEntitlements = (sellerId: Id<'Seller'>): SellerEntitlements => ({
  sellerId,
  plan: DEFAULT_SELLER_PLAN,
  assistantSeller: null,
  photoStudio: null,
});

export const MEMBERSHIPS_FACADE = Symbol('MEMBERSHIPS_FACADE');
