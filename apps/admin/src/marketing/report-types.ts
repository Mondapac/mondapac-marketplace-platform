import { SETTLEMENT_VIEW_PERMISSION } from '../commission/types.ts';
import { PROMOTIONS_MANAGE } from '../promotions/types.ts';
import { CAMPAIGNS_VIEW, type CampaignGoal, type CampaignState } from './types.ts';

// The results of one campaign as reporting's route answers them (marketing plan PR 4.4). Money is a
// digit string of minor units with tax; a count that is held back (1 to 4, or one that would tell it) is null.

/** Every key the API asks for the results; net revenue asks one more and is null without it. */
export const canReadResults = (permissionKeys: readonly string[]): boolean =>
  [CAMPAIGNS_VIEW, SETTLEMENT_VIEW_PERMISSION, PROMOTIONS_MANAGE].every((key) =>
    permissionKeys.includes(key),
  );

export const campaignReportPath = (campaignId: string): string =>
  `reporting/admin/campaigns/${encodeURIComponent(campaignId)}`;

/** Why a campaign has no figures at all. */
type NoFigures = 'not-started' | 'preparing' | 'too-many-orders';

export interface CampaignSourceResult {
  readonly kind: 'link' | 'partner';
  readonly id: string;
  readonly orders: number | null;
  readonly sales: string | null;
}

export interface CampaignFigures {
  readonly sales: string;
  /** Some goods are missing: the shop of an older discount is not known. */
  readonly salesIncomplete: boolean;
  readonly averageOrder: string;
  readonly buyers: {
    readonly newBuyers: number;
    readonly repeatOrders: number;
    readonly unknownOrders: number;
  } | null;
  readonly platformCost: string;
  readonly sellersCost: string;
}

export interface CampaignResults {
  readonly status: 'ready' | 'not-enough-data' | NoFigures;
  readonly minimum: number;
  readonly orders: number | null;
  readonly leftOut: {
    readonly cancelled: number;
    readonly refunded: number;
    readonly waiting: number;
  } | null;
  readonly bySource: {
    readonly links: number | null;
    readonly partners: number | null;
    readonly discountOnly: number | null;
  } | null;
  /** Only the links and partner codes that brought an order. */
  readonly sources: readonly CampaignSourceResult[];
  readonly figures: CampaignFigures | null;
}

export interface CampaignMargin {
  readonly status: 'complete' | 'withheld' | 'not-enough-data' | 'unavailable' | NoFigures;
  readonly reason: 'history-not-loaded' | 'ledger-not-ready' | 'too-few-orders' | null;
  readonly net: string | null;
  readonly perOrder: string | null;
  readonly counted: number | null;
  readonly orders: number | null;
}

export interface CampaignReport {
  readonly state: CampaignState;
  /** False: this Market counts no links, so no order can come from one. */
  readonly countsLinks: boolean;
  readonly currency: string;
  readonly generatedAt: string;
  readonly results: CampaignResults;
  readonly margin: CampaignMargin | null;
}

/** The figure a goal is about; null when the results do not measure it. */
export const GOAL_FIGURE: Readonly<
  Record<CampaignGoal, 'newBuyers' | 'repeatOrders' | 'averageOrder' | null>
> = {
  NEW_BUYERS: 'newBuyers',
  REPEAT_ORDERS: 'repeatOrders',
  BIGGER_BASKET: 'averageOrder',
  NEW_SELLERS: null,
  CATEGORY_SALES: null,
};

/**
 * What one link or partner code brought. The answer names only those that brought an order: another
 * one brought none, but beside a row that is held back its zero would tell more of that row.
 */
export function broughtBy(
  report: CampaignReport,
  kind: CampaignSourceResult['kind'],
  id: string,
): Pick<CampaignSourceResult, 'orders' | 'sales'> {
  const found = report.results.sources.find((one) => one.kind === kind && one.id === id);
  if (found !== undefined) return found;
  return report.results.sources.some((one) => one.kind === kind && one.orders === null)
    ? { orders: null, sales: null }
    : { orders: 0, sales: '0' };
}
