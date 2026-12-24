import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ProgramAudience, ProgramStatus } from '../../domain/programs';
import type { BenefitUse, PlanOffer, VersionContent } from '../../domain/version-content';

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

/** A published version of a plan; the live one is that with the highest number. */
export interface LiveVersion {
  readonly id: Id<'MembershipPlanVersion'>;
  readonly number: number;
  readonly publishedAt: Temporal.Instant;
  /** The stored parts, whose shape the reader checks for the part it needs. */
  readonly content: VersionContent;
  /** `content.benefits`, always a list (the CHECK of the table). */
  readonly benefits: readonly BenefitUse[];
  readonly offers: readonly PlanOffer[];
}

/** A published version in the list of a plan's versions. */
export interface VersionSummary extends Pick<LiveVersion, 'id' | 'number' | 'publishedAt'> {
  /** Null when the seed published it. */
  readonly publishedBy: Id<'Account'> | null;
  /** Null for the seed and for versions of before publishing asked for one. */
  readonly reason: string | null;
  readonly appliesToMembers: boolean;
}

/** A version of any state but `discarded`, with all it holds. */
export interface StoredVersion {
  readonly id: Id<'MembershipPlanVersion'>;
  readonly planId: Id<'MembershipPlan'>;
  readonly state: 'draft' | 'scheduled' | 'published';
  /** Null until it is published. */
  readonly number: number | null;
  readonly content: VersionContent;
  readonly offers: readonly PlanOffer[];
}

/** The facts of a publish. */
export interface PublishFacts {
  readonly number: number;
  readonly publishedAt: Temporal.Instant;
  readonly publishedBy: Id<'Account'> | null;
  /** 1 to 500 characters; null for the seed and today's plans page. */
  readonly reason: string | null;
  readonly appliesToMembers: boolean;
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

export interface NewPublishedVersion extends PublishFacts {
  readonly id: Id<'MembershipPlanVersion'>;
  readonly planId: Id<'MembershipPlan'>;
  readonly content: VersionContent;
  readonly offers: readonly PlanOffer[];
}

/** The one draft of a plan. */
export interface DraftRecord {
  readonly id: Id<'MembershipPlanVersion'>;
  readonly planId: Id<'MembershipPlan'>;
  /** 1 when made, +1 for each save. */
  readonly revision: number;
  /** The live number when the draft was made; null when the plan had none. */
  readonly basedOnNumber: number | null;
  readonly content: VersionContent;
  readonly offers: readonly PlanOffer[];
  readonly updatedAt: Temporal.Instant;
  readonly updatedBy: Id<'Account'> | null;
}

/** A plan with its live version and its draft, each when it has one. */
export interface PlanDetail extends PlanRecord {
  readonly live: LiveVersion | null;
  readonly draft: DraftRecord | null;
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
  /** The programs of the Market, oldest first (at most `limit`). */
  listPrograms(market: MarketContext, limit: number): Promise<readonly ProgramRecord[]>;
  program(market: MarketContext, id: Id<'MembershipProgram'>): Promise<ProgramRecord | null>;
  /** The plans of the programs, retired ones too, lowest rank first. */
  plansOf(
    market: MarketContext,
    programIds: readonly Id<'MembershipProgram'>[],
  ): Promise<readonly PlanDetail[]>;
  plan(market: MarketContext, id: Id<'MembershipPlan'>): Promise<PlanDetail | null>;
  /** Published versions by id, live or not: what members hold. */
  publishedVersions(
    market: MarketContext,
    ids: readonly Id<'MembershipPlanVersion'>[],
  ): Promise<readonly LiveVersion[]>;
  /** False when the Market has the key already; waits for a concurrent add of the same key. */
  addProgram(market: MarketContext, record: ProgramRecord): Promise<boolean>;
  addPlan(market: MarketContext, record: PlanRecord): Promise<boolean>;
  /** False when the plan already has the number. */
  addPublishedVersion(market: MarketContext, version: NewPublishedVersion): Promise<boolean>;
  /** False when the plan has a draft already. */
  addDraft(market: MarketContext, draft: DraftRecord): Promise<boolean>;
  /** Replaces the draft's content, offers and base number; false when its revision is no longer `expected`. */
  saveDraft(market: MarketContext, draft: DraftRecord, expected: number): Promise<boolean>;
  /** The newest published versions of a plan, newest first, without content. */
  versionsOf(
    market: MarketContext,
    planId: Id<'MembershipPlan'>,
    limit: number,
  ): Promise<readonly VersionSummary[]>;
  /** Null also for a discarded version. */
  version(market: MarketContext, id: Id<'MembershipPlanVersion'>): Promise<StoredVersion | null>;
  publishedNumber(
    market: MarketContext,
    planId: Id<'MembershipPlan'>,
    number: number,
  ): Promise<LiveVersion | null>;
  /**
   * Of each plan, the newest version that also applies to the members of older ones. Null entries are
   * left out.
   */
  versionsForMembers(
    market: MarketContext,
    planIds: readonly Id<'MembershipPlan'>[],
  ): Promise<ReadonlyMap<Id<'MembershipPlan'>, LiveVersion>>;
  /** Publishes a draft at `revision` or a scheduled version; false when it is no longer that. */
  publishVersion(
    market: MarketContext,
    from: {
      readonly id: Id<'MembershipPlanVersion'>;
      readonly state: 'draft' | 'scheduled';
      readonly revision: number | null;
    },
    facts: PublishFacts,
  ): Promise<boolean>;
  /** Freezes a draft for its schedule; false when its revision is no longer `revision`. */
  freezeDraft(
    market: MarketContext,
    id: Id<'MembershipPlanVersion'>,
    revision: number,
  ): Promise<boolean>;
  /** Makes a scheduled version the plan's draft again, or sets it aside when the plan has one. */
  releaseVersion(
    market: MarketContext,
    id: Id<'MembershipPlanVersion'>,
    to: 'draft' | 'discarded',
  ): Promise<void>;
  /** False when the program's version is no longer `expected`. */
  setProgramStatus(
    market: MarketContext,
    program: Pick<ProgramRecord, 'id' | 'status' | 'version'>,
    by: Id<'Account'>,
    at: Temporal.Instant,
    expected: number,
  ): Promise<boolean>;
}

export const PLAN_BUILDER_REPOSITORY = Symbol('PLAN_BUILDER_REPOSITORY');
