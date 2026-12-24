import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { AssistantSellerEntitlement, PhotoStudioEntitlement } from '../domain/entitlements';
import type { GroupResult } from '../domain/evaluation/conditions';
import type { SourceKind } from '../domain/evaluation/decide-membership';
import type { BenefitKey } from '../domain/library/benefits';
import { DEFAULT_SELLER_PLAN, type SellerPlanCode } from '../domain/plans';

/** Where a seller's entitlement comes from: its plan, or an admin override until `endsAt`. */
export type EntitlementSource =
  { readonly kind: 'plan' } | { readonly kind: 'override'; readonly endsAt: Temporal.Instant };

/** An entitlement the seller has now, with its limits. */
export interface EntitlementGrant<V> {
  readonly value: V;
  readonly source: EntitlementSource;
}

/** The plan a member is on, as data: its id, its key in the program and its name for a panel. */
export interface PlanRef {
  readonly id: Id<'MembershipPlan'>;
  readonly key: string;
  readonly name: string;
}

/**
 * The single answer to "what is this seller entitled to" (membership plan section 9 row M1). Every
 * module that gates on a membership asks this, never a plan code. `assistantSeller` is null when
 * the seller has no `assistant.seller` entitlement, or one with `enabled: false`. `photoStudio` is
 * the seller's background removal (`catalog.photo-studio`): an override, else the plan's row, else
 * the plan's default; null only when it cannot be read (fail closed: no background removal).
 * `plan` knows only the three plans of M1: a seller on any other plan reads `starter` there, while
 * `planRef` names the true plan and the entitlements are that plan's own (ADR-0063 decision 7).
 * `planRef` is null while the Market's plans are not seeded, and in the fail-closed answer.
 */
export interface SellerEntitlements {
  readonly sellerId: Id<'Seller'>;
  readonly plan: SellerPlanCode;
  readonly planRef: PlanRef | null;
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
  /**
   * The plan a buyer is on, computed at the moment of the call by the evaluator's own rules. Only the
   * buyer itself or the system actor may ask; anyone else gets `unknown`.
   */
  buyerLevel(context: CallContext, accountId: Id<'Account'>): Promise<BuyerLevel>;
  /**
   * Everything a member's plans give now, across every program: of the same benefit twice the better
   * one, never the sum; an admin override of a seller wins over its plan. Only the member itself or
   * the system actor may ask; anyone else gets `unknown`.
   */
  memberBenefits(context: CallContext, subject: MemberSubject): Promise<MemberBenefits>;
}

/** Who a membership question is about. */
export type MemberSubject =
  | { readonly kind: 'buyer'; readonly accountId: Id<'Account'> }
  | { readonly kind: 'seller'; readonly sellerId: Id<'Seller'> };

/**
 * How far a buyer is from the next plan up, and from keeping the one it reached by conditions; each
 * condition with what the buyer has and needs, in minor units of the Market's currency or as a count
 * (`have` is null when it is not known).
 */
export interface LevelProgress {
  readonly next: { readonly plan: PlanRef; readonly conditions: GroupResult } | null;
  readonly keep: GroupResult | null;
}

/**
 * The plan a buyer is on now. `none`: no program for buyers is on and nothing was given to them, or
 * no plan is for them. `unknown`: it could not be read; show nothing, and never read it as `none`.
 */
export type BuyerLevel =
  | {
      readonly state: 'known';
      readonly planRef: PlanRef;
      /** When the plan ends if nothing else happens; null for no end. */
      readonly until: Temporal.Instant | null;
      /** Why: bought (`pass`), given (`admin`, `invite`), reached (`orders`) or the `default` plan. */
      readonly source: SourceKind | 'default';
      readonly progress: LevelProgress;
    }
  | { readonly state: 'none' }
  | { readonly state: 'unknown' };

/** One benefit a member has now: a piece of the plan library that works, with its parsed value. */
export interface MemberBenefit {
  readonly key: BenefitKey;
  readonly value: Readonly<Record<string, unknown>>;
  readonly source:
    | { readonly kind: 'plan'; readonly plan: PlanRef }
    | { readonly kind: 'override'; readonly endsAt: Temporal.Instant };
}
export type MemberBenefits =
  | { readonly state: 'known'; readonly benefits: readonly MemberBenefit[] }
  /** It could not be read: give nothing, take nothing away that was promised. */
  | { readonly state: 'unknown' };

/** The default plan and no entitlement: the answer whenever anything fails (fail closed). */
export const emptyEntitlements = (sellerId: Id<'Seller'>): SellerEntitlements => ({
  sellerId,
  plan: DEFAULT_SELLER_PLAN,
  planRef: null,
  assistantSeller: null,
  photoStudio: null,
});

export const MEMBERSHIPS_FACADE = Symbol('MEMBERSHIPS_FACADE');
