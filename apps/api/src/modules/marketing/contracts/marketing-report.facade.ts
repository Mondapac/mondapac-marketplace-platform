import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { ComingUp, ComingUpQuery } from '../../../platform/work-queue/coming-up';
import type {
  WorkQueueCount,
  WorkQueueCountQuery,
} from '../../../platform/work-queue/work-queue-count';
import type { CampaignState } from '../domain/campaign';
import type { OrderSource } from '../domain/campaign-link';

/** The most orders one campaign answers; with more, `orders` is null. */
export const MAX_CAMPAIGN_ORDERS = 50_000;

/** An order that a link or a partner code of the campaign brought. */
export interface CampaignSourcedOrder {
  readonly orderId: Id<'Order'>;
  readonly source: OrderSource;
  /**
   * A friend's invite brought the buyer: when this is the buyer's first order, the invite is its one
   * source and the order is not the campaign's. Always false for a partner's code, which wins.
   */
  readonly friendIfFirst: boolean;
}

/** What `reporting` needs of a campaign to add up its results (marketing plan PR 4.4). */
export interface CampaignForReport {
  readonly state: CampaignState;
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant;
  readonly currency: string;
  /** False: the Market counts no links, so no order can come from one. */
  readonly countsLinks: boolean;
  /** The promotions whose discounts are the campaign's: its own and those of its partner codes. */
  readonly promotionIds: readonly Id<'Promotion'>[];
  /** Placed, paid or not: the reader leaves out what was not kept. Null: too many to answer. */
  readonly orders: readonly CampaignSourcedOrder[] | null;
}

/** The most orders one period answers: a section of a page reads them, so fewer than a campaign's. */
export const MAX_PERIOD_ORDERS = 20_000;

/** An order placed in a period that something of marketing, or a friend, brought. */
export interface PeriodSourcedOrder {
  readonly orderId: Id<'Order'>;
  /** Null: only a friend's invite, which counts for a first order alone. */
  readonly source: OrderSource | null;
  /** As in {@link CampaignSourcedOrder}. */
  readonly friendIfFirst: boolean;
}

/** A link that brought an order, as the admins know it. */
export interface LinkForReport {
  readonly id: Id<'CampaignLink'>;
  readonly label: string;
  readonly campaignId: Id<'Campaign'>;
  readonly campaignName: string;
}

/** Half-open: `from` is in it, `to` is not. */
export interface OrderSourcesWindow {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
}

/** Where the orders placed in a period came from, over all campaigns (marketing plan PR 4.5). */
export interface OrderSourcesForReport {
  /** False: the Market counts no links now; older orders may still have one. */
  readonly countsLinks: boolean;
  /** Placed, paid or not, each once. Null: too many to answer. */
  readonly orders: readonly PeriodSourcedOrder[] | null;
  /** The links named in `orders`. */
  readonly links: readonly LinkForReport[];
}

export type OrderSourcesForReportFailure =
  AccessDenied | { readonly code: 'marketing.unavailable' };

export type CampaignForReportFailure =
  | AccessDenied
  | { readonly code: 'marketing.not-found' }
  | { readonly code: 'marketing.unavailable' };

/** How shops referred by shops did (marketing plan PR 3.10). Counts only: no shop is named. */
export interface ShopReferralFigures {
  /** Shops can invite shops now: the Market lets them and the terms in force are open. */
  readonly open: boolean;
  /** The goal of the terms in force; null before the first ones. */
  readonly goal: {
    readonly amount: bigint;
    readonly currency: string;
    readonly days: number;
  } | null;
  /** Shops that joined by another shop's invite in the window. */
  readonly joined: number;
  /**
   * Shops that reached the sales goal in the window, whenever they joined; one held for an admin is
   * among them, a rejected one is not.
   */
  readonly reached: number;
  /** Waiting for an admin now, as on the admin work queue. */
  readonly held: number;
}

export const CAMPAIGN_AHEAD_KINDS = [
  'campaign-starts',
  'campaign-ends',
  'campaign-email',
  'campaign-push',
] as const;

/** One thing a campaign does soon (dashboard plan PR 3): it starts, ends, or sends to customers. */
export interface CampaignAhead {
  readonly kind: (typeof CAMPAIGN_AHEAD_KINDS)[number];
  readonly ends: boolean;
  readonly at: Temporal.Instant;
  /** The campaign, also of an email or a notification, which has no name of its own. */
  readonly campaignId: Id<'Campaign'>;
  readonly name: string;
}

/** What `marketing` tells `reporting` of its campaigns (PR 4.4, 4.5) and `dashboard` of its queue. */
export interface MarketingReportFacade {
  /**
   * The time, promotions and sourced orders of a campaign. Key `marketing.campaign.view`, an admin
   * acting as themselves. One read-only unit, so never call it inside one. A campaign that has not
   * started has no orders.
   */
  campaignForReport(
    context: CallContext,
    request: { readonly campaignId: string },
  ): Promise<Result<CampaignForReport, CampaignForReportFailure>>;
  /**
   * The one source of every order placed in the half-open window. The same key and rules as
   * {@link campaignForReport}.
   */
  orderSourcesForReport(
    context: CallContext,
    window: OrderSourcesWindow,
  ): Promise<Result<OrderSourcesForReport, OrderSourcesForReportFailure>>;
  /**
   * The shop referrals of the half-open window and those held now, also while the Market's switch is
   * off. Key `marketing.seller-referral.view`, an admin acting as themselves. One read-only unit.
   */
  shopReferralFigures(
    context: CallContext,
    window: OrderSourcesWindow,
  ): Promise<Result<ShopReferralFigures, AccessDenied>>;
  /**
   * The shop referrals held for an admin, for the admin work queue (PR 3.7). Key
   * `marketing.seller-referral.view`, platform admins only.
   */
  referralsToReview(
    context: CallContext,
    query: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>>;
  /**
   * The planned campaigns that start or end in the window and the emails and notifications scheduled
   * to go out in it, for the dashboard's "Next 7 days". Key `marketing.campaign.view`, platform
   * admins only.
   */
  campaignsAhead(
    context: CallContext,
    query: ComingUpQuery,
  ): Promise<Result<ComingUp<CampaignAhead>, AccessDenied>>;
}

/** Nest token of the {@link MarketingReportFacade}, exported by `MarketingModule`. */
export const MARKETING_REPORT_FACADE = Symbol('MARKETING_REPORT_FACADE');
