import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { AssistantSellerEntitlement, PhotoStudioEntitlement } from '../domain/entitlements';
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
}

/** The default plan and no entitlement: the answer whenever anything fails (fail closed). */
export const emptyEntitlements = (sellerId: Id<'Seller'>): SellerEntitlements => ({
  sellerId,
  plan: DEFAULT_SELLER_PLAN,
  planRef: null,
  assistantSeller: null,
  photoStudio: null,
});

export const MEMBERSHIPS_FACADE = Symbol('MEMBERSHIPS_FACADE');
