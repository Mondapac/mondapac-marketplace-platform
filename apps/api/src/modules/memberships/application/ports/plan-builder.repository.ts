import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ProgramAudience, ProgramStatus } from '../../domain/programs';
import type { PlanOffer } from '../../domain/public-plans';
import type { BenefitUse, VersionContent } from '../../domain/version-content';

export interface ProgramRecord {
  readonly id: Id<'MembershipProgram'>;
  readonly key: string;
  readonly name: string;
  readonly audience: ProgramAudience;
  readonly timeZone: string;
  readonly status: ProgramStatus;
  readonly version: number;
  readonly createdAt: Temporal.Instant;
  /** Null when the seed made it. */
  readonly createdBy: Id<'Account'> | null;
}

export interface PlanRecord {
  readonly id: Id<'MembershipPlan'>;
  readonly programId: Id<'MembershipProgram'>;
  readonly key: string;
  readonly rank: number;
  readonly isDefault: boolean;
  readonly retiredAt: Temporal.Instant | null;
  readonly version: number;
  readonly createdAt: Temporal.Instant;
  readonly createdBy: Id<'Account'> | null;
}

/** The published version of a plan with the highest number. */
export interface LiveVersion {
  readonly id: Id<'MembershipPlanVersion'>;
  readonly number: number;
  readonly publishedAt: Temporal.Instant;
  /** The stored parts, whose shape the reader checks for the part it needs. */
  readonly content: VersionContent;
  /** `content.benefits`, always a list (the CHECK of the table). */
  readonly benefits: readonly BenefitUse[];
  readonly hasOffers: boolean;
}

export interface LivePlan extends Pick<PlanRecord, 'id' | 'key' | 'isDefault'> {
  readonly version: LiveVersion;
}

/** A version of a plan that a page of the store may show, with its offers in order. */
export interface PageVersion {
  readonly content: VersionContent;
  readonly offers: readonly PlanOffer[];
}

/** A plan that is not retired, for the pages of the store. */
export interface PagePlan extends Pick<PlanRecord, 'id' | 'programId' | 'key' | 'isDefault'> {
  /** The live version; null: never published. */
  readonly live: PageVersion | null;
  /** The open draft, only when asked for. */
  readonly draft: PageVersion | null;
}

export interface NewPublishedVersion {
  readonly id: Id<'MembershipPlanVersion'>;
  readonly planId: Id<'MembershipPlan'>;
  readonly number: number;
  readonly content: VersionContent;
  readonly publishedAt: Temporal.Instant;
  readonly publishedBy: Id<'Account'> | null;
}

/**
 * The plan builder's store (`memberships.programs`, `.plans`, `.plan_versions`, `.plan_offers`),
 * always scoped by the Market. Writes run in the caller's open read-write unit.
 */
export interface PlanBuilderRepository {
  /**
   * Of the program `programKey`: the plan `planKey` and the live default plan, each only when it
   * has a published version. A retired plan is answered: it takes no new member but keeps its own.
   */
  livePlans(
    market: MarketContext,
    programKey: string,
    planKey: string | null,
  ): Promise<readonly LivePlan[]>;
  /** Every plan of the program with a published version, lowest rank first. */
  allLivePlans(market: MarketContext, programKey: string): Promise<readonly LivePlan[]>;
  /** The programs that are not retired, oldest first; with an id, that one or none. */
  programsForPages(
    market: MarketContext,
    programId?: Id<'MembershipProgram'>,
  ): Promise<readonly ProgramRecord[]>;
  /** The plans of these programs that are not retired, lowest rank first. */
  plansForPages(
    market: MarketContext,
    programIds: readonly Id<'MembershipProgram'>[],
    drafts: boolean,
  ): Promise<readonly PagePlan[]>;
  /**
   * Holds the plan until the unit ends, so publishes of one plan follow one another: read the live
   * version after it. False when there is no such plan.
   */
  lockPlan(market: MarketContext, planId: Id<'MembershipPlan'>): Promise<boolean>;
  /** False when the Market has the key already; waits for a concurrent add of the same key. */
  addProgram(market: MarketContext, record: ProgramRecord): Promise<boolean>;
  addPlan(market: MarketContext, record: PlanRecord): Promise<boolean>;
  /** False when the plan already has the number. */
  addPublishedVersion(market: MarketContext, version: NewPublishedVersion): Promise<boolean>;
}

export const PLAN_BUILDER_REPOSITORY = Symbol('PLAN_BUILDER_REPOSITORY');
