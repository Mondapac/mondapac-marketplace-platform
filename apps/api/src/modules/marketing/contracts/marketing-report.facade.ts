import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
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

export type CampaignForReportFailure =
  | AccessDenied
  | { readonly code: 'marketing.not-found' }
  | { readonly code: 'marketing.unavailable' };

/** What `marketing` tells `reporting` of one campaign (marketing plan PR 4.4). Ids only. */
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
}

/** Nest token of the {@link MarketingReportFacade}, exported by `MarketingModule`. */
export const MARKETING_REPORT_FACADE = Symbol('MARKETING_REPORT_FACADE');
