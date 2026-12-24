import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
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

/**
 * The campaigns of a Market and the promotions linked to them. A change names the version it was
 * decided on: `false` means another change was faster and nothing was written.
 */
export interface CampaignRepository {
  insert(market: MarketContext, campaign: CampaignRecord): Promise<void>;
  find(market: MarketContext, id: Id<'Campaign'>): Promise<CampaignRecord | null>;
  /** Writes `campaign` over the stored row of version `campaign.version - 1`. */
  update(market: MarketContext, campaign: CampaignRecord): Promise<boolean>;
  /** Deletes the draft with its links. */
  deleteDraft(market: MarketContext, id: Id<'Campaign'>, version: number): Promise<boolean>;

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
  promotionIdsOf(market: MarketContext, id: Id<'Campaign'>): Promise<readonly Id<'Promotion'>[]>;
  /** `false`: one of `added` already belongs to a campaign; the caller's unit must not commit. */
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
}

export const CAMPAIGN_REPOSITORY = Symbol('MARKETING_CAMPAIGN_REPOSITORY');
