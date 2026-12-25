import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { BudgetLevel, LinkSpend } from '../../domain/budget';
import type { ContentKind, ContentRef } from '../../domain/content';
import type {
  CampaignGoal,
  CampaignKind,
  CampaignRecord,
  CampaignState,
} from '../../domain/campaign';

export const CAMPAIGN_SORTS = ['starts', 'ends', 'name', 'created', 'budget'] as const;
export type CampaignSort = (typeof CAMPAIGN_SORTS)[number];

export interface CampaignCriteria {
  /** Part of the name; already trimmed. */
  readonly text: string | null;
  readonly state: CampaignState | null;
  /** Empty is any goal, and any kind below. */
  readonly goals: readonly CampaignGoal[];
  readonly kinds: readonly CampaignKind[];
  readonly occasionKey: string | null;
  /** Only these campaigns (the chosen rows of a file); null is all. */
  readonly onlyIds: readonly Id<'Campaign'>[] | null;
}

export interface CampaignWindow {
  readonly sort: CampaignSort;
  readonly descending: boolean;
  readonly offset: number;
  readonly limit: number;
}

export interface CampaignRow {
  readonly campaign: CampaignRecord;
  readonly promotionCount: number;
}

export interface CampaignLink extends LinkSpend {
  readonly promotionId: Id<'Promotion'>;
}

/** A campaign the budget check looks at. */
export interface WatchedCampaign {
  readonly campaign: CampaignRecord;
  /** What promotions that were taken out had spent for it. */
  readonly unlinkedMinor: bigint;
  readonly links: readonly CampaignLink[];
}

/** A planned campaign that holds a piece of site content. */
export type PlannedHolder = Pick<CampaignRecord, 'id' | 'name' | 'startsAt' | 'endsAt'>;

/** The time of a planned campaign. */
export interface PlannedTime {
  readonly start: Temporal.Instant;
  readonly end: Temporal.Instant;
}

/**
 * The campaigns of a Market and the promotions linked to them. A change names the version it was
 * decided on: `false` means another change was faster and nothing was written.
 */
export interface CampaignRepository {
  insert(market: MarketContext, campaign: CampaignRecord): Promise<void>;
  find(market: MarketContext, id: Id<'Campaign'>): Promise<CampaignRecord | null>;
  /** Writes `campaign` over the stored row of version `campaign.version - 1`. */
  update(market: MarketContext, campaign: CampaignRecord): Promise<boolean>;
  /** Whether an order came from one of its links or partner codes. */
  hasOrders(market: MarketContext, id: Id<'Campaign'>): Promise<boolean>;
  /** Whether an email was written for it; a campaign with one is not deleted. */
  hasEmails(market: MarketContext, id: Id<'Campaign'>): Promise<boolean>;
  /** Deletes the draft with its promotions, links and partner codes; never one with orders. */
  /** `in-use`: an email was written for it at the same moment; the unit must end. */
  deleteDraft(
    market: MarketContext,
    id: Id<'Campaign'>,
    version: number,
  ): Promise<'removed' | 'in-use' | 'none'>;

  search(
    market: MarketContext,
    criteria: CampaignCriteria,
    window: CampaignWindow,
    now: Temporal.Instant,
  ): Promise<{ readonly rows: readonly CampaignRow[]; readonly total: number }>;
  /** The number of campaigns in each state under the criteria, whose own `state` is ignored. */
  countByState(
    market: MarketContext,
    criteria: CampaignCriteria,
    now: Temporal.Instant,
  ): Promise<Readonly<Record<CampaignState | 'ALL', number>>>;
  /** The campaigns whose time touches `[from, to)`, earliest start first. */
  overlapping(
    market: MarketContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    limit: number,
  ): Promise<readonly CampaignRecord[]>;

  /** The linked promotions, earliest added first (those of one change in no defined order). */
  linksOf(market: MarketContext, id: Id<'Campaign'>): Promise<readonly CampaignLink[]>;
  /**
   * What a removed promotion had spent stays in the campaign's spend. `false`: one of `added` already
   * belongs to a campaign; the caller's unit must not commit.
   */
  changePromotions(
    market: MarketContext,
    id: Id<'Campaign'>,
    change: {
      readonly added: readonly Id<'Promotion'>[];
      readonly removed: readonly Id<'Promotion'>[];
      readonly at: Temporal.Instant;
      readonly by: Id<'Account'>;
    },
  ): Promise<boolean>;

  /** The linked site content, earliest added first (that of one change by kind and id). */
  contentOf(market: MarketContext, id: Id<'Campaign'>): Promise<readonly ContentRef[]>;
  /** The same piece may belong to other campaigns too. */
  changeContent(
    market: MarketContext,
    id: Id<'Campaign'>,
    change: {
      readonly added: readonly ContentRef[];
      readonly removed: readonly ContentRef[];
      readonly at: Temporal.Instant;
      readonly by: Id<'Account'>;
    },
  ): Promise<void>;

  /**
   * The times of the planned campaigns that hold each piece, over or not, by `contentKey`. A piece
   * none holds is absent.
   */
  plannedTimesOf(
    market: MarketContext,
    refs: readonly ContentRef[],
  ): Promise<ReadonlyMap<string, readonly PlannedTime[]>>;

  /**
   * The planned campaigns that hold each piece of one kind, over or not, the earliest start first,
   * by the piece's own id (of the slide for a SLIDE). A piece none holds is absent.
   */
  plannedHoldersOf(
    market: MarketContext,
    kind: ContentKind,
    ids: readonly ContentRef['id'][],
  ): Promise<ReadonlyMap<string, readonly PlannedHolder[]>>;

  /** Planned campaigns that started and end after `endsAfter`, by id, after the id `after`. */
  watched(
    market: MarketContext,
    window: {
      readonly startedBy: Temporal.Instant;
      readonly endsAfter: Temporal.Instant;
      readonly after: Id<'Campaign'> | null;
    },
    limit: number,
  ): Promise<readonly WatchedCampaign[]>;
  /**
   * Writes a reading of the budget check over the campaign as it was read: `false` when its version
   * moved on, and nothing was written. The version stays: an admin's open form is not refused.
   */
  recordSpend(
    market: MarketContext,
    id: Id<'Campaign'>,
    version: number,
    reading: {
      readonly spentMinor: bigint;
      readonly level: BudgetLevel;
      readonly at: Temporal.Instant;
      /** Only the links whose numbers changed. */
      readonly links: readonly CampaignLink[];
    },
  ): Promise<boolean>;
}

export const CAMPAIGN_REPOSITORY = Symbol('MARKETING_CAMPAIGN_REPOSITORY');
