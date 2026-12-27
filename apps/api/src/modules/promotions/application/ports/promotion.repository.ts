import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { DisplayStatus } from '../../domain/display-status';
import type {
  CreatableType,
  Funding,
  PromotionRecord,
  PromotionStatus,
  SystemPurpose,
} from '../../domain/promotion';
import type { SaleRun } from '../../domain/was-price';

/** How much a promotion has been used (written by package T2; read here). */
export interface UsageRecord {
  readonly usesCount: number;
  readonly spentMinor: bigint;
  readonly sellerShareMinor: bigint;
  readonly platformShareMinor: bigint;
}

export interface PromotionFilter {
  readonly status?: PromotionStatus;
  /** A seller's own promotions; undefined for all. */
  readonly ownerSellerId?: Id<'Seller'>;
  readonly limit: number;
}

/** What the admin list sorts by; `USES` is the count of uses (never money). */
export const PROMOTION_SORTS = ['CREATED', 'STARTS', 'ENDS', 'NAME', 'USES'] as const;
export type PromotionSort = (typeof PROMOTION_SORTS)[number];

/** A tab of the list as the repository takes it: a display status, or the open review queue. */
export type StatusCriterion = DisplayStatus | 'NEEDS_REVIEW';

/** One search of the admin list. Every part but the paging may be empty (no restriction). */
export interface PromotionSearch {
  /** Part of the name, or the start of the code; already trimmed. */
  readonly text: string | null;
  /** Empty is any type. */
  readonly types: readonly CreatableType[];
  /** Platform promotions (no owner seller) or seller promotions. */
  readonly owner: 'PLATFORM' | 'SELLER' | null;
  /** Only the promotions of this seller: always set for the seller's own list. */
  readonly ownerSellerId?: Id<'Seller'>;
  readonly funding: Funding | null;
  /** The tab or status filter; null is all. */
  readonly criterion: StatusCriterion | null;
  /** The promotions with an open review entry (what `NEEDS_REVIEW` means). */
  readonly reviewPromotionIds: readonly Id<'Promotion'>[];
  /**
   * The Viewer sees no budget state: a promotion whose budget is spent is `ACTIVE` here, as it is
   * for anyone who may not read budgets.
   */
  readonly hideBudget: boolean;
  /** The Status filter beside the tab (`criterion`): a row must match both. */
  readonly shown?: DisplayStatus | null;
  /** Only these promotions (the budget warning, or the chosen rows of a file). */
  readonly onlyIds?: readonly Id<'Promotion'>[] | null;
  readonly sort: PromotionSort;
  readonly descending: boolean;
  readonly offset: number;
  readonly limit: number;
}

/** A running promotion that has a budget, with its spend by the usage counters. */
export interface RunningBudget {
  readonly id: Id<'Promotion'>;
  readonly type: CreatableType;
  readonly budgetMinor: bigint;
  /** 0 for the wallet-credit types: their spend is in the credits. */
  readonly spentMinor: bigint;
}

export interface PromotionSearchPage {
  readonly records: readonly PromotionRecord[];
  /** How many promotions match the whole search, not just this page. */
  readonly total: number;
}

/**
 * How many promotions match a search for each tab: `ALL` and every {@link StatusCriterion}.
 * The counts follow the search's text, type, owner and funding but not its own criterion.
 */
export type CriterionCounts = ReadonlyMap<StatusCriterion | 'ALL', number>;

/**
 * A row lock that could not be taken (the row kept moving under the reader). The use cases answer
 * it as `promotions.invalid-state` (409): the caller reads again and retries.
 */
export class LockContendedError extends Error {
  constructor(readonly what: string) {
    super(`${what}-lock-contended`);
    this.name = 'LockContendedError';
  }
}

/** What a cart touches: only promotions that can apply to it are read. */
export interface LiveScope {
  readonly sellerIds: readonly Id<'Seller'>[];
  readonly productIds: readonly Id<'Product'>[];
}

/** The promotions of a Market (`promotions.promotions` and its targets and counters). */
export interface PromotionRepository {
  /**
   * Inserts the promotion with its targets and a zeroed usage row; `duplicate-code` when the Market
   * already has the code, or a promotion of the same `systemPurpose`.
   */
  insert(market: MarketContext, record: PromotionRecord): Promise<'inserted' | 'duplicate-code'>;
  /** Changes the editable columns and replaces the targets as a set. */
  update(market: MarketContext, record: PromotionRecord): Promise<void>;
  /** Which of these (normalised) codes a promotion of the Market already has, in one lookup. */
  existingCodes(market: MarketContext, codes: readonly string[]): Promise<ReadonlySet<string>>;
  find(market: MarketContext, id: Id<'Promotion'>): Promise<PromotionRecord | null>;
  /** The promotion the platform keeps for this purpose, whatever its status; null before it is made. */
  findByPurpose(market: MarketContext, purpose: SystemPurpose): Promise<PromotionRecord | null>;
  /** The promotion with this (normalised) public code, whatever its status; null for none. */
  findByCode(market: MarketContext, code: string): Promise<PromotionRecord | null>;
  /**
   * The promotion with its row locked until the unit ends, so two changes of one promotion run
   * one after the other and the second decides on what the first left (a budget raise cannot slip
   * past the fresh-code check by racing another). Use it for every read that a write depends on.
   */
  findForUpdate(market: MarketContext, id: Id<'Promotion'>): Promise<PromotionRecord | null>;
  findMany(
    market: MarketContext,
    ids: readonly Id<'Promotion'>[],
  ): Promise<readonly PromotionRecord[]>;
  /** The active promotions with a code, not in a test, that end from `from` until before `to`. */
  codesEndingBetween(
    market: MarketContext,
    from: Temporal.Instant,
    to: Temporal.Instant,
  ): Promise<readonly Id<'Promotion'>[]>;
  /** Newest first. */
  list(market: MarketContext, filter: PromotionFilter): Promise<readonly PromotionRecord[]>;
  /** One page of the admin list with the number of matches; `now` decides what has ended. */
  search(
    market: MarketContext,
    search: PromotionSearch,
    now: Temporal.Instant,
  ): Promise<PromotionSearchPage>;
  /** The count of each tab for a search. */
  countByCriterion(
    market: MarketContext,
    search: PromotionSearch,
    now: Temporal.Instant,
  ): Promise<CriterionCounts>;
  /**
   * The ACTIVE promotions with a budget that have started and not ended at `now`; of one seller
   * when `ownerSellerId` is given.
   */
  runningBudgets(
    market: MarketContext,
    now: Temporal.Instant,
    ownerSellerId?: Id<'Seller'>,
  ): Promise<readonly RunningBudget[]>;
  /**
   * The sales that may have lowered the price of one unit of this seller inside `[from, to)`,
   * whatever their status and products now: its own and the platform's sales of the types in
   * `UNIT_SALE_TYPES`, a shared campaign only when the seller ever joined it. Left out is what was
   * neither running nor changed in that time. At most `limit`.
   */
  listSaleRuns(
    market: MarketContext,
    scope: {
      readonly sellerId: Id<'Seller'>;
      readonly from: Temporal.Instant;
      readonly to: Temporal.Instant;
    },
    limit: number,
  ): Promise<readonly SaleRun[]>;
  /**
   * ACTIVE promotions that have started and not ended at `now` and that can apply to a cart with
   * these sellers and products: the platform's promotions and the promotions of a seller in the
   * cart, each without a product target or with one of the cart's products. One with hours is left
   * out while its owner's clock is outside them.
   */
  listLive(
    market: MarketContext,
    now: Temporal.Instant,
    scope: LiveScope,
  ): Promise<readonly PromotionRecord[]>;
  /**
   * ACTIVE promotions of these types that have started and not ended at `now`, any owner, by id.
   * For what is not tied to a cart's sellers or products. One with hours is left out outside them.
   */
  listLiveOfTypes(
    market: MarketContext,
    now: Temporal.Instant,
    types: readonly PromotionRecord['type'][],
  ): Promise<readonly PromotionRecord[]>;
  /**
   * How many promotions of the seller count against the Market maximum: ACTIVE or PENDING_APPROVAL
   * and not ended at `now`. Paused, rejected and ended promotions do not.
   */
  countCounting(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    now: Temporal.Instant,
  ): Promise<number>;
  /**
   * How many promotions of the Market name this manual customer group in their MANUAL_GROUP
   * segment and are live or may become live: ACTIVE, PENDING_APPROVAL or PAUSED, and not ended at
   * `now` (customers management phase 2b: the warning when an admin archives the group).
   */
  countGroupSegmentUses(
    market: MarketContext,
    groupId: string,
    now: Temporal.Instant,
  ): Promise<number>;
  /**
   * The co-funded campaigns a seller may join now: ACTIVE, not ended at `now` (a campaign that has
   * not started yet is included), and aimed at all sellers or at this one. Soonest start first.
   */
  listOpenCampaigns(
    market: MarketContext,
    now: Temporal.Instant,
    sellerId: Id<'Seller'>,
    /** Only this campaign, when given (the preview reads one). */
    promotionId?: Id<'Promotion'>,
  ): Promise<readonly PromotionRecord[]>;
  /**
   * The platform's real promotions this admin made that work like a gift (a code, or for a manual
   * group), that no second admin ever approved, and that ran or changed since `since`.
   */
  listGivenAlone(
    market: MarketContext,
    madeBy: Id<'Account'>,
    since: Temporal.Instant,
  ): Promise<readonly PromotionRecord[]>;
  usageOf(
    market: MarketContext,
    ids: readonly Id<'Promotion'>[],
  ): Promise<ReadonlyMap<Id<'Promotion'>, UsageRecord>>;
}

export const PROMOTION_REPOSITORY = Symbol('PROMOTIONS_PROMOTION_REPOSITORY');
