import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AssistantSellerEntitlement, PhotoStudioEntitlement } from '../domain/entitlements';
import type { GroupResult } from '../domain/evaluation/conditions';
import type { SourceKind } from '../domain/evaluation/decide-membership';
import type { BenefitKey } from '../domain/library/benefits';
import type { ProgramAudience, ProgramStatus } from '../domain/programs';
import type { PublicPlan } from '../domain/public-plans';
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

/** The plan of a buyer at a past moment; null: on none. */
export type BuyerPlanAt =
  | { readonly state: 'known'; readonly plan: Pick<PlanRef, 'id' | 'key'> | null }
  | { readonly state: 'unknown' };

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

/** A program as the store's pages show it: its public plans, in rank order. */
export interface PublicProgram {
  readonly id: string;
  readonly audience: ProgramAudience;
  readonly plans: readonly PublicPlan[];
}

/** {@link PublicProgram} in the preview of a page. */
export interface PreviewProgram extends PublicProgram {
  /** Drafts are drawn, or the program is off: buyers do not see this now. */
  readonly draft: boolean;
}

/** A plan of the buyers' club, for a text that buyers read. */
export interface BuyerPlanName {
  readonly name: string;
  /**
   * Buyers may hear of it: it is published and its program is on, or somebody has it. Otherwise it has
   * no members, and its name is not public yet.
   */
  readonly known: boolean;
}

/** A program an admin may put on a page: names and states only, no price and no value. */
export interface ProgramChoice {
  readonly id: string;
  readonly name: string;
  readonly audience: ProgramAudience;
  readonly status: Exclude<ProgramStatus, 'retired'>;
  /** The plans that are not retired, in rank order. */
  readonly plans: readonly {
    readonly id: string;
    readonly name: string;
    /** It has a published version; only then can the store show it. */
    readonly published: boolean;
  }[];
  /** The benefits of the live versions that a comparison can show, by key. */
  readonly benefits: readonly string[];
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
   * The plan a buyer was on at a past moment (a job or a consumed event only; rule `system`). A plan
   * without a rate or a benefit of its own is still named. `unknown`: ask again later.
   */
  buyerPlanAt(
    context: CallContext,
    accountId: Id<'Account'>,
    at: Temporal.Instant,
  ): Promise<BuyerPlanAt>;
  /**
   * Everything a member's plans give now, across every program: of the same benefit twice the better
   * one, never the sum; an admin override of a seller wins over its plan. Only the member itself or
   * the system actor may ask; anyone else gets `unknown`.
   */
  memberBenefits(context: CallContext, subject: MemberSubject): Promise<MemberBenefits>;
  /**
   * What anyone may read of a program: only while it is on, only published versions, only plans open
   * to the public and only benefits in force; never how many members there are. Null for every
   * other program (off, retired, unknown, another Market's), all alike, and when it cannot be read.
   * Rule `anonymous`.
   */
  publicProgram(
    context: CallContext,
    programId: string,
    language: string | null,
  ): Promise<PublicProgram | null>;
  /**
   * The program for the preview of a page an admin opened: with drafts, and also while it is off,
   * when that admin's session is live and still holds `memberships.plan.view`; for any other admin
   * exactly what {@link publicProgram} answers. The caller has checked the preview link itself.
   */
  previewProgram(
    context: CallContext,
    admin: { readonly accountId: Id<'Account'>; readonly sessionId: Id<'Session'> },
    programId: string,
    language: string | null,
  ): Promise<PreviewProgram | null>;
  /**
   * The programs an admin may put on a page. Null when the caller is not an admin or the store
   * cannot be read.
   */
  programChoices(context: CallContext): Promise<readonly ProgramChoice[] | null>;
  /**
   * The buyers' plans that are not retired, by plan id (a job only; rule `system`). Null when the store
   * cannot be read.
   */
  buyerPlanNames(context: CallContext): Promise<ReadonlyMap<string, BuyerPlanName> | null>;
  /**
   * The buyer programs, and the plan each of these customers (at most 500) is on, as last evaluated.
   * Rule `permissions [memberships.member.view]`, admins only, with the caller's own context. A
   * customer without an entry has never been evaluated: say so, do not name a plan.
   */
  adminBuyerPlans(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<Result<BuyerPlans, { readonly code: string }>>;
  /**
   * The accounts of the buyers on a plan, at most `limit`; none for an unknown plan. The same rule
   * as {@link adminBuyerPlans}.
   */
  adminBuyersOnPlan(
    context: CallContext,
    planId: Id<'MembershipPlan'>,
    limit: number,
  ): Promise<Result<BuyersOnPlan, { readonly code: string }>>;
  /**
   * How many of these customers (at most 20,000) are on each plan of the programs that are on, in rank order,
   * as last evaluated; paused ones are on none, and a plan with none of them is left out. The same rule as
   * {@link adminBuyerPlans}.
   */
  adminBuyerCounts(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<Result<readonly BuyerPlanCount[], { readonly code: string }>>;
}

/** How many of the customers asked for are on a plan. */
export interface BuyerPlanCount {
  readonly programId: string;
  readonly programName: string;
  readonly name: string;
  readonly members: number;
}

/** The buyer programs of a Market with the stored plans of the customers asked for. */
export interface BuyerPlans {
  readonly programs: readonly {
    readonly id: string;
    readonly name: string;
    readonly status: ProgramStatus;
    /** Every plan of the program, in rank order. */
    readonly plans: readonly { readonly id: string; readonly name: string }[];
  }[];
  readonly members: readonly {
    readonly accountId: Id<'Account'>;
    readonly programId: string;
    /** Null: on no plan of the program. */
    readonly planId: string | null;
    readonly paused: boolean;
  }[];
}

export interface BuyersOnPlan {
  readonly accountIds: readonly Id<'Account'>[];
  /** There are more than the limit asked for. */
  readonly more: boolean;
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
      /** Why: bought (`pass`), taken with `points`, given (`admin`, `invite`), reached (`orders`) or the `default` plan. */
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
