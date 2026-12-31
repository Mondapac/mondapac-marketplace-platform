// What `GET dashboard/admin/kpis` answers (apps/api AdminKpisBody). Money is minor units as a
// string with its currency; rates are basis points; a section the session has no key for is null.

import { POINTS_VIEW } from '../points-program/types.ts';
import { POPUP_READ_PERMISSION } from '../content/popups/popup-types.ts';
import type { Funding, PromotionType } from '../promotions/types.ts';
import { REFERRAL_VIEW } from '../referrals/types.ts';
import { SELLER_REFERRAL_VIEW } from '../seller-referral/types.ts';

export const KPI_PERIODS = ['today', '7d', '30d', 'month'] as const;
export type KpiPeriod = (typeof KPI_PERIODS)[number];
/** A preset, or `custom` (a from/to range in the address). */
export type KpiPeriodId = KpiPeriod | 'custom';
export const DEFAULT_KPI_PERIOD: KpiPeriod = '7d';

export const isKpiPeriod = (value: unknown): value is KpiPeriod =>
  typeof value === 'string' && (KPI_PERIODS as readonly string[]).includes(value);

/**
 * The sections `GET dashboard/admin/kpis?sections=` takes (the API's closed set, ADMIN_KPI_SECTIONS;
 * any other name is a 400). A section not asked for is null, like one without its key. The
 * `highlight-` names, `net-revenue`, `commission` and `seller-sign-ups` are read only when named.
 */
export type KpiSectionName =
  | 'operations'
  | 'finance'
  | 'orders-by-status'
  | 'orders-by-state'
  | 'market-target'
  | 'shopping-funnel'
  | 'zero-result-searches'
  | 'discount-cost'
  | 'new-buyers'
  | 'running-discounts'
  | 'coupons'
  | 'campaign-link-sales'
  | 'friend-referrals'
  | 'shop-referrals'
  | 'points-program'
  | 'delivery-costs'
  | 'net-revenue'
  | 'commission'
  | 'abandoned-carts'
  | 'reviews'
  | 'guest-sign-ups'
  | 'seller-sign-ups'
  | 'top-sellers'
  | 'top-categories'
  | 'uncertified-listings'
  | 'sellers-at-risk'
  | 'listings'
  | 'certificates-expiring'
  | 'payouts-on-hold'
  | 'dispute-rate'
  | 'highlight-sales'
  | 'highlight-orders'
  | 'highlight-delivery-costs'
  | 'highlight-sellers'
  | 'highlight-catalogue'
  | 'highlight-customers'
  | 'highlight-marketing'
  | 'highlight-finance'
  | 'highlight-tax';

/** The keys that open the two sections; the card is asked for when the session holds either. */
export const KPI_ORDERS_PERMISSION = 'ordering.order.view';
/** The key that opens the sellers pages the top-sellers card links to. */
export const KPI_SELLERS_PERMISSION = 'sellers.seller.view';
/** With the sellers key, opens the sellers' access state (approved, suspended and the rest). */
export const SELLER_ACCESS_PERMISSION = 'identity.seller-access.view';
export const KPI_MONEY_PERMISSION = 'commission-payouts.settlement.view';
/** With the money key, opens the month against the Market's monthly revenue target. */
export const KPI_TARGET_PERMISSION = 'settings.monthly-revenue-target.view';
/** Opens the Sales target settings page the target card's Edit link goes to. */
export const KPI_TARGET_MANAGE_PERMISSION = 'settings.monthly-revenue-target.manage';
/** The key of the zero-result searches (the catalogue team's view). */
export const KPI_CATALOG_PERMISSION = 'catalog.product.view';
/** With the money key, opens the discount cost (spend is for promotion managers). */
export const KPI_PROMOTIONS_PERMISSION = 'promotions.promotion.manage';
/** With the two keys of the discount cost, opens the sales by campaign link. */
export const KPI_CAMPAIGNS_PERMISSION = 'marketing.campaign.view';
/** With the same two, open the two halves of Referrals: the keys of the pages they lead to. */
export const KPI_FRIEND_REFERRALS_PERMISSION = REFERRAL_VIEW;
export const KPI_SHOP_REFERRALS_PERMISSION = SELLER_REFERRAL_VIEW;
/** With the same two, opens the points program: the key of its report. */
export const KPI_POINTS_PERMISSION = POINTS_VIEW;
/** With the orders key (the rate is of paid seller orders), opens the dispute rate. */
export const KPI_DISPUTES_PERMISSION = 'commission-payouts.dispute.view';
/** The key of the reviews card (reviews settings; platform administrator only). */
export const KPI_REVIEWS_PERMISSION = 'reviews.settings.view';
/** With the orders key, opens the result of the guest sign-up form (the key of the popups list). */
export const KPI_POPUPS_PERMISSION = POPUP_READ_PERMISSION;
/** The key of the delivery costs card (protected; the Viewer role does not hold it). */
export const KPI_DELIVERY_COSTS_PERMISSION = 'reporting.delivery-report.view';
/** The key of Mondapac's own GST (protected): the same as of the Tax report. */
export const KPI_OWN_TAX_PERMISSION = 'reporting.tax-report.view';
/** The keys of the live counts (listings, certificates, sellers at risk, holds, disputes). */
export const KPI_HEALTH_PERMISSIONS = [
  'catalog.product.view',
  'sellers.seller.view',
  'certification.seller-certificate.view',
  KPI_MONEY_PERMISSION,
  KPI_DISPUTES_PERMISSION,
] as const;

/** A group of figures is asked for on the key of its section (the API leaves it out otherwise). */
export interface KpiAllowed {
  readonly money: boolean;
  readonly orders: boolean;
  readonly health: boolean;
  /** The monthly target card: the money key and the target view key (dashboards v2, phase 2). */
  readonly target: boolean;
  /** The zero-result searches card: `catalog.product.view`. */
  readonly searches: boolean;
  /** The discount cost card: the money key and `promotions.promotion.manage`. */
  readonly discounts: boolean;
  /** The sales by campaign link: the two keys of the discount cost and `marketing.campaign.view`. */
  readonly campaignLinks: boolean;
  /** Friends invited by buyers: the same two and `promotions.referral.view`. */
  readonly friendReferrals: boolean;
  /** Shops referred by shops: the same two and `marketing.seller-referral.view`. */
  readonly shopReferrals: boolean;
  /** The points program: the same two and `loyalty.program.view`. */
  readonly pointsProgram: boolean;
  /** The reviews card of the last 30 days: `reviews.settings.view`. */
  readonly reviews: boolean;
  /** The result of the guest sign-up form: the orders key and `storefront.popup.read`. */
  readonly guestSignUps: boolean;
  /** The delivery costs card: `reporting.delivery-report.view`. */
  readonly deliveryCosts: boolean;
  /**
   * Net revenue and its parts: the money key, the delivery costs key and
   * `promotions.promotion.manage`, all three. With the money key alone the commission shows instead.
   */
  readonly netRevenue: boolean;
  /** Mondapac's own GST beside net revenue: `reporting.tax-report.view`. */
  readonly ownTax: boolean;
  /** The seller sign-ups: the sellers key and that of their access state. */
  readonly sellerSignUps: boolean;
  /** The dispute rate: `commission-payouts.dispute.view` and the orders key. */
  readonly disputes: boolean;
}

export const allowedOf = (permissionKeys: readonly string[]): KpiAllowed => {
  const keys = new Set(permissionKeys);
  const discounts = keys.has(KPI_MONEY_PERMISSION) && keys.has(KPI_PROMOTIONS_PERMISSION);
  return {
    money: keys.has(KPI_MONEY_PERMISSION),
    orders: keys.has(KPI_ORDERS_PERMISSION),
    health: KPI_HEALTH_PERMISSIONS.some((key) => keys.has(key)),
    target: keys.has(KPI_MONEY_PERMISSION) && keys.has(KPI_TARGET_PERMISSION),
    searches: keys.has(KPI_CATALOG_PERMISSION),
    discounts,
    campaignLinks: discounts && keys.has(KPI_CAMPAIGNS_PERMISSION),
    friendReferrals: discounts && keys.has(KPI_FRIEND_REFERRALS_PERMISSION),
    shopReferrals: discounts && keys.has(KPI_SHOP_REFERRALS_PERMISSION),
    pointsProgram: discounts && keys.has(KPI_POINTS_PERMISSION),
    reviews: keys.has(KPI_REVIEWS_PERMISSION),
    guestSignUps: keys.has(KPI_ORDERS_PERMISSION) && keys.has(KPI_POPUPS_PERMISSION),
    deliveryCosts: keys.has(KPI_DELIVERY_COSTS_PERMISSION),
    sellerSignUps: keys.has(KPI_SELLERS_PERMISSION) && keys.has(SELLER_ACCESS_PERMISSION),
    netRevenue: [
      KPI_MONEY_PERMISSION,
      KPI_DELIVERY_COSTS_PERMISSION,
      KPI_PROMOTIONS_PERMISSION,
    ].every((key) => keys.has(key)),
    ownTax: keys.has(KPI_OWN_TAX_PERMISSION),
    disputes: keys.has(KPI_DISPUTES_PERMISSION) && keys.has(KPI_ORDERS_PERMISSION),
  };
};

/**
 * The section the net revenue card reads: the whole figure with its three keys, the commission alone
 * with the money key. Never both.
 */
export const netRevenueSections = ({
  netRevenue,
  money,
}: Pick<KpiAllowed, 'netRevenue' | 'money'>): readonly KpiSectionName[] =>
  netRevenue ? ['net-revenue'] : money ? ['commission'] : [];

/** True when the session may be shown any of the KPI cards (the page then reads them). */
export const wantsKpis = (allowed: KpiAllowed): boolean =>
  allowed.money ||
  allowed.orders ||
  allowed.health ||
  allowed.searches ||
  allowed.reviews ||
  allowed.deliveryCosts;

export interface KpiDelta {
  /** Basis points: a percentage change, or for a rate the difference in points. */
  readonly value: number;
  readonly direction: 'up' | 'down' | 'flat';
  readonly state: 'ok' | 'na';
}

export interface KpiMoney {
  readonly amountMinor: string;
  readonly currency: string;
}

export interface OperationsValues {
  readonly ordersPaid: number;
  readonly ordersCancelled: number;
  readonly cancelRateBp: number | null;
  readonly ordersShipped: number;
  readonly onTimeRateBp: number | null;
  readonly ordersDelivered: number;
  readonly refunds: number;
}

export interface OperationsPoint {
  readonly day: string;
  readonly ordersPaid: number;
  readonly ordersCancelled: number;
  readonly refunds: number;
}

export interface FinanceValues {
  readonly gmvWithTax: KpiMoney;
  readonly gmvWithoutTax: KpiMoney;
  readonly refundedWithTax: KpiMoney;
  readonly refundRateBp: number | null;
  readonly netSalesWithTax: KpiMoney;
  readonly averageOrderWithTax: KpiMoney | null;
}

export interface FinancePoint {
  readonly day: string;
  readonly gmvWithTax: string;
  readonly gmvWithoutTax: string;
  readonly refundedWithTax: string;
}

export type KpiSection<K> =
  | { readonly status: 'ok'; readonly refreshedAt?: string | null; readonly kpis: K }
  | { readonly status: 'error' };

export interface OperationsKpis {
  /** Sellers with at least one paid order in the period; null when it could not be read. */
  readonly sellersWithOrders: number | null;
  readonly current: OperationsValues;
  readonly previous: OperationsValues;
  readonly deltas: Readonly<Record<keyof OperationsValues, KpiDelta>>;
  readonly series: readonly OperationsPoint[];
  readonly previousSeries: readonly OperationsPoint[];
}

export interface FinanceKpis {
  readonly currency: string;
  readonly current: FinanceValues;
  readonly previous: FinanceValues;
  readonly deltas: Readonly<Record<keyof FinanceValues, KpiDelta>>;
  readonly series: readonly FinancePoint[];
  readonly previousSeries: readonly FinancePoint[];
}

export interface TopSellerRow {
  readonly sellerId: string;
  /** The public store name; null when it could not be read. */
  readonly storeName: string | null;
  readonly gmvWithTax: KpiMoney;
  readonly ordersPaid: number;
  readonly onTimeRateBp: number | null;
  readonly refundRateBp: number | null;
}

export interface TopSellersKpis {
  readonly rows: readonly TopSellerRow[];
}

export interface TopCategoryRow {
  readonly categoryId: string;
  /** The category's name; null when it is gone or its goods had no readable category. */
  readonly name: string | null;
  readonly salesWithTax: KpiMoney;
  /** The same category in the period before, wherever it ranked then; absent in an older answer. */
  readonly previousSalesWithTax?: KpiMoney;
  readonly orders: number;
}

export interface TopCategoriesKpis {
  /** Biggest sales first, at most five. */
  readonly rows: readonly TopCategoryRow[];
  /** Every other category together; null (or absent in an older answer) when there is none. */
  readonly other?: {
    readonly salesWithTax: KpiMoney;
    readonly previousSalesWithTax: KpiMoney;
  } | null;
}

/** A count of the health card: its number, or `error`. */
export type HealthCount =
  { readonly status: 'ok'; readonly count: number } | { readonly status: 'error' };

export type NotRecorded = {
  readonly status: 'not-available';
  readonly reason: 'not-reported' | 'not-recorded';
};

/**
 * The parts of net revenue in the order they are read (the API's NET_REVENUE_PARTS). The first two
 * are added, the other five are costs sent as positive amounts.
 */
export const NET_REVENUE_PARTS = [
  'commission',
  'deliveryResult',
  'platformDiscounts',
  'cashbackAndCredits',
  'platformRefunds',
  'fees',
  'lostDisputes',
] as const;
export type NetRevenuePart = (typeof NET_REVENUE_PARTS)[number];

/** Why a range has no amount. */
export type NetRevenueReason = 'history-not-loaded' | 'ledger-not-ready' | 'too-few-orders';

export interface NetRevenueCoverage {
  /** The orders paid in the range. */
  readonly orders: number;
  /** The orders in the amounts; the others are left out whole. */
  readonly counted: number;
  readonly leftOut: {
    readonly waiting: number;
    readonly disputed: number;
    readonly unknown: number;
    readonly notRecorded: number;
  };
}

/** One range: whole, or withheld with its reason. Never a partial sum, never a zero in its place. */
export type NetRevenueRange =
  | {
      readonly status: 'complete';
      readonly total: KpiMoney;
      readonly parts: Readonly<Record<NetRevenuePart, KpiMoney>>;
      /** The part of `cashbackAndCredits` given in the range without an order. */
      readonly creditsWithoutOrder: KpiMoney;
      /** Of the GMV without GST of the counted orders; null with no sales. */
      readonly takeRateBp: number | null;
      readonly coverage: NetRevenueCoverage;
    }
  | {
      readonly status: 'withheld';
      readonly reason: NetRevenueReason;
      /** The parts that are not read yet; only with `history-not-loaded`. */
      readonly missing: readonly string[];
      readonly coverage: NetRevenueCoverage;
    };

export interface NetRevenueKpis {
  readonly current: NetRevenueRange;
  readonly previous: NetRevenueRange;
  readonly deltas: { readonly total: KpiDelta; readonly takeRateBp: KpiDelta };
  /** Deliveries in the delivery result whose cost is an estimate; null while withheld. */
  readonly estimatedDeliveries: number | null;
  /** What Stripe billed besides the fees of orders, not in net revenue; null while not known. */
  readonly accountFees: { readonly amount: KpiMoney; readonly readUntil: string | null } | null;
}

export type CommissionRange = {
  readonly orders: number;
  /** Of them, the orders whose commission is known. */
  readonly known: number;
} & (
  | { readonly status: 'complete'; readonly amount: KpiMoney }
  | { readonly status: 'withheld'; readonly reason: NetRevenueReason }
);

/** What a viewer without all three keys of net revenue sees in its place. */
export interface CommissionKpis {
  readonly current: CommissionRange;
  readonly previous: CommissionRange;
  readonly change: KpiDelta;
}

export type SameDayShare =
  | {
      readonly status: 'available';
      readonly sameDay: number;
      readonly paid: number;
      readonly rateBp: number;
    }
  | { readonly status: 'not-enough-data'; readonly paid: number; readonly minimum: number }
  | {
      readonly status: 'not-available';
      readonly reason: 'method-unknown';
      readonly unknownMethod: number;
    };

export interface OrdersByStatusKpis {
  readonly paid: number;
  readonly toShip: number;
  readonly shipped: number;
  readonly delivered: number;
  readonly cancelled: number;
  readonly refunded: number;
  readonly cancelledRateBp: number | null;
  readonly refundedRateBp: number | null;
  readonly sameDayShare: SameDayShare;
}

export interface ListingsHealth {
  readonly status: 'ok' | 'error';
  readonly active?: number;
  readonly outOfStock?: number;
  readonly outOfStockRateBp?: number | null;
}

export interface CertificatesExpiring {
  readonly status: 'ok' | 'error';
  readonly count?: number;
  readonly withinDays?: number;
}

export interface PayoutsOnHold {
  readonly status: 'ok' | 'error';
  readonly count?: number;
  /** The money the holds keep is not recorded per hold yet: never shown as 0. */
  readonly amount?: NotRecorded;
}

export interface DisputeRate {
  readonly status: 'ok' | 'error';
  readonly disputes?: number;
  readonly paidSellerOrders?: number;
  readonly rateBp?: number | null;
}

export interface MarketHealth {
  readonly uncertifiedListings: HealthCount | null;
  readonly sellersAtRisk: HealthCount | null;
  readonly listings: ListingsHealth | null;
  readonly certificatesExpiring: CertificatesExpiring | null;
  readonly payoutsOnHold: PayoutsOnHold | null;
  readonly disputeRate: DisputeRate | null;
}

// Dashboards v2, phase 2. Each section is null without its key(s) and `error` when its read failed;
// `not-enough-data` carries no figure, never a zero.

export interface StateShare {
  /** Region code of the delivery address (a pickup counts in the store's state). */
  readonly state: string;
  readonly orders: number;
  readonly shareBp: number;
}

export interface OtherShare {
  readonly orders: number;
  readonly shareBp: number;
}

export type OrdersByStateKpis =
  | {
      readonly status: 'available';
      readonly paid: number;
      /** Biggest first, at most eight. */
      readonly states: readonly StateShare[];
      readonly other: OtherShare | null;
      /** Paid orders with no state recorded yet; never folded into a state. */
      readonly unknown: OtherShare | null;
    }
  | { readonly status: 'not-enough-data'; readonly paid: number; readonly minimum: number };

export type MonthForecast =
  | { readonly status: 'estimate'; readonly amount: string }
  | {
      readonly status: 'not-enough-data';
      readonly daysElapsed: number;
      readonly minimumDays: number;
    };

/** The current calendar month against a target (the Market's) or a goal (the seller's). */
export interface MonthFigures {
  /** `YYYY-MM` of the Market's zone. */
  readonly month: string;
  readonly lastMonth: string;
  readonly timezone: string;
  /** ISO 4217; every amount is in it (minor units as a string). */
  readonly currency: string;
  readonly daysInMonth: number;
  readonly dayOfMonth: number;
  /** Days still to sell in, today included. */
  readonly daysLeft: number;
  readonly monthToDate: string;
  readonly lastMonthTotal: string;
  readonly forecast: MonthForecast;
  /** Null while none is set. */
  readonly target: string | null;
  readonly progressBp: number | null;
  readonly paceBp: number | null;
  readonly toGo: string | null;
  readonly perDayToGo: string | null;
}

export interface MarketTargetKpis extends MonthFigures {
  readonly refreshedAt: string | null;
}

export interface FunnelStepKpi {
  /** Customer-days; null when under five (hidden), never 0. */
  readonly count: number | null;
  /** Of the step before; null for the first step or when hidden. */
  readonly rateBp: number | null;
  readonly change: KpiDelta;
  readonly rateChange: KpiDelta;
}

export interface ShoppingFunnelKpis {
  readonly status: 'available' | 'not-enough-data';
  readonly minimum?: number;
  readonly viewed?: FunnelStepKpi;
  readonly carted?: FunnelStepKpi;
  readonly checkedOut?: FunnelStepKpi;
  readonly paid?: FunnelStepKpi;
  readonly recordedDays: number;
  readonly periodDays: number;
}

/** The stages of a seller sign-up, in order (the API's own names). */
export type SellerSignUpStage =
  | 'started'
  | 'emailProven'
  | 'business'
  | 'store'
  | 'address'
  | 'submitted'
  | 'approved'
  | 'firstProduct'
  | 'firstSale';

export interface SellerSignUpStageKpi {
  readonly stage: SellerSignUpStage;
  /** Sign-ups of the period that reached this stage and every one before it. */
  readonly count: number;
  /** Null with fewer than five to divide by. */
  readonly ofStartedBp: number | null;
  readonly ofPreviousBp: number | null;
  /** The median time from the stage before; null with fewer than five. */
  readonly medianSeconds: number | null;
}

export interface SellerSignUpsKpis {
  readonly stages: readonly SellerSignUpStageKpi[];
  readonly startToSubmittedSeconds: number | null;
}

export interface ZeroResultQuery {
  /** The folded text as searched. Data, never markup: render it as a plain text node only. */
  readonly query: string;
  readonly searches: number;
  readonly searcherDays: number;
  readonly days: number;
}

export interface ZeroResultSearchesKpis {
  readonly status: 'available' | 'not-enough-data';
  readonly minimumSearchers?: number;
  /** At most ten, most searches first. */
  readonly queries?: readonly ZeroResultQuery[];
  readonly recordedDays: number;
  readonly periodDays: number;
}

export interface DiscountKindCost {
  /**
   * `points-reward`: what buyers took with points, absent without any. `seller-referral`: commission
   * not taken, no discount; absent where the Market gives none.
   */
  readonly kind:
    'promotion' | 'first-order' | 'free-shipping' | 'coupon' | 'points-reward' | 'seller-referral';
  /** Null: 1 to 4 uses, every figure of the kind held back ("fewer than 5"), never 0. */
  readonly uses: number | null;
  readonly amount: KpiMoney | null;
  readonly platformShare: KpiMoney | null;
  readonly shareBp: number | null;
}

export interface DiscountCostKpis {
  readonly status: 'available' | 'not-enough-data';
  readonly orders: number;
  readonly minimum?: number;
  readonly amount?: KpiMoney;
  readonly platformShare?: KpiMoney;
  readonly sellerShare?: KpiMoney;
  readonly platformShareBp?: number | null;
  /** `amount` of the period's GMV; null without sales. */
  readonly gmvShareBp?: number | null;
  readonly change?: KpiDelta;
  readonly previousAmount?: KpiMoney;
  readonly byKind?: readonly DiscountKindCost[];
  /** By cancelled orders. Null when 1 to 4 orders gave a discount back (held back). */
  readonly released?: { readonly orders: number; readonly amount: KpiMoney } | null;
  /** By refunds. Null when held back, and while `refundsCounted` is false. */
  readonly returned?: { readonly orders: number; readonly amount: KpiMoney } | null;
  /** False while the older orders are read: a refunded discount is then still in `amount`. */
  readonly refundsCounted?: boolean;
}

/** Whether an earlier group of new buyers bought again; the group's days are always told. */
export type BoughtAgainKpi = {
  readonly withinDays: number;
  readonly group: { readonly from: string; readonly to: string };
} & (
  | { readonly status: 'not-enough-data'; readonly minimum: number }
  /** Only this figure could not be read. */
  | { readonly status: 'unavailable' }
  | {
      readonly status: 'available';
      readonly buyers: number;
      readonly boughtAgain: number;
      readonly rateBp: number;
    }
);

/** What the first-order discount did for the new buyers. */
export type FirstOrderEffectKpi =
  /** The older orders are still being read. */
  | { readonly status: 'preparing' }
  | { readonly status: 'not-enough-data'; readonly minimum: number }
  | {
      readonly status: 'available';
      readonly costPerNewBuyer: KpiMoney;
      readonly orders: number;
      readonly shareBp: number;
    };

export type FriendInvitesKpi =
  | { readonly status: 'unavailable' }
  | { readonly status: 'not-enough-data'; readonly minimum: number }
  | { readonly status: 'available'; readonly buyers: number; readonly shareBp: number };

export interface NewBuyersKpis {
  /** Each checkout once, however many sellers it had. */
  readonly newBuyers: number;
  readonly previousNewBuyers: number;
  readonly change: KpiDelta;
  /** Paid seller orders; `unknown` were paid before it was recorded and belong in neither. */
  readonly orders: { readonly first: number; readonly repeat: number; readonly unknown: number };
  readonly boughtAgain: BoughtAgainKpi;
  /** Null: the discount is off and was not used, so its figures are left out. */
  readonly firstOrderDiscount: FirstOrderEffectKpi | null;
  /** Null, or left out by an older API: no invite brought anybody, or it is not for this viewer. */
  readonly friendInvites?: FriendInvitesKpi | null;
}

export interface RunningBudget {
  /** `month`: the budget of this calendar month, whatever the period. */
  readonly period: 'total' | 'month';
  readonly amount: KpiMoney;
  readonly spent: KpiMoney;
  /** Whole percent, at most 100. */
  readonly percent: number;
  /** `warning` from 80%. */
  readonly level: 'ok' | 'warning' | 'used-up';
}

export type RunningFigures =
  | { readonly status: 'preparing' }
  | { readonly status: 'not-enough-data'; readonly minimum: number }
  | {
      readonly status: 'available';
      readonly orders: number;
      /** Null: not known for any of the orders. */
      readonly sales: KpiMoney | null;
      /** Some older orders are missing from `sales`. */
      readonly salesIncomplete: boolean;
      readonly cost: KpiMoney;
    };

export interface RunningDiscount {
  readonly key: string;
  /** A Market setting has no name and no promotion page: it is edited in Settings > Promotions. */
  readonly source: 'promotion' | 'market-setting';
  readonly type: PromotionType | 'FIRST_ORDER';
  readonly name: string | null;
  /** Null: the platform's own. */
  readonly seller: { readonly id: string; readonly storeName: string | null } | null;
  readonly payer: Funding;
  readonly endsAt: string | null;
  /** Null: no limit. */
  readonly budget: RunningBudget | null;
  readonly figures: RunningFigures;
}

export interface RunningDiscountsKpis {
  /** Every discount running now, also those not in `rows`. */
  readonly running: number;
  /** At most five, the most sales first. */
  readonly rows: readonly RunningDiscount[];
}

/** `off`: coupons are off in the Market and left nothing to tell, so there is no card. */
export type CouponsKpis =
  | { readonly status: 'off' }
  | {
      readonly status: 'available';
      /** Uses of codes and coupons, the `coupon` row of the cost; 1 to 4 are too few to show. */
      readonly uses: number;
      /** Of them, uses of a code anybody may type. */
      readonly publicUses: number;
      readonly previousUses: number;
      readonly change: KpiDelta;
      /** Null: 1 to 4 uses, held back. */
      readonly amount: KpiMoney | null;
      /** Coupons that ended in the period without one use. */
      readonly endedUnused: number;
      /** Null without `promotions.promotion.view`; `amount` is part of the amount above. */
      readonly apology: { readonly uses: number; readonly amount: KpiMoney | null } | null;
      /** Now, whatever the period; null while coupons are off. */
      readonly now: { readonly ready: number; readonly endingSoon: number } | null;
      readonly endsSoonDays: number;
      /** False while refunded discounts are still in `amount`. */
      readonly refundsCounted: boolean;
    };

/** One source of orders; null figures are held back together. */
export interface LinkSalesRow {
  readonly source: 'link' | 'other-links' | 'partner-codes' | 'friend-invites';
  /** The link of a `link` row. */
  readonly link: {
    readonly id: string;
    readonly label: string;
    readonly campaignId: string;
    readonly campaignName: string;
  } | null;
  readonly orders: number | null;
  readonly sales: KpiMoney | null;
}

/** What campaign links, partner codes and friends' invites brought, each order in one row. */
export type CampaignLinkSalesKpis =
  /** The Market has no marketing. */
  | { readonly status: 'off' }
  /** `countsLinks` false: the Market counts no links now, so only older orders can have one. */
  | { readonly status: 'too-many-orders'; readonly countsLinks: boolean }
  | {
      readonly status: 'not-enough-data';
      readonly countsLinks: boolean;
      /** No order at all; else there are 1 to 4. */
      readonly none: boolean;
      readonly minimum: number;
    }
  | {
      readonly status: 'available';
      readonly countsLinks: boolean;
      readonly orders: number;
      readonly sales: KpiMoney;
      /** Of the period's GMV; null without sales. */
      readonly gmvShareBp: number | null;
      readonly rows: readonly LinkSalesRow[];
    };

/** Rewards given in the period; the amount of 1 to 4 is held back (null). */
export interface RewardsGiven {
  readonly count: number;
  readonly amount: KpiMoney | null;
}

/** `off`: friends cannot be invited now and nothing is left to tell, so this half is absent. */
export type FriendReferralsKpis =
  | { readonly status: 'off' }
  | {
      readonly status: 'available';
      /** Friends who joined by an invite in the period. */
      readonly invites: number;
      /** Of them, those with a delivered first order large enough for the reward by now. */
      readonly firstOrders: number;
      /** Null below five invites. */
      readonly firstOrdersBp: number | null;
      /** Null: none, and none can be given now. */
      readonly rewards: RewardsGiven | null;
      /** Now, whatever the period; null while promotions are off. */
      readonly held: number | null;
      /** False while refunded coupons are still in `rewards`. */
      readonly refundsCounted: boolean;
    };

/** `off` as for {@link FriendReferralsKpis}. */
export type ShopReferralsKpis =
  | { readonly status: 'off' }
  | {
      readonly status: 'available';
      readonly joined: number;
      /** Reached the goal in the period, whenever they joined. */
      readonly reached: number;
      /** Of the terms in force; null before the first ones. */
      readonly goal: { readonly amount: KpiMoney; readonly days: number } | null;
      /** The row `seller-referral` of the marketing cost; null as above. */
      readonly rewards: RewardsGiven | null;
      readonly held: number;
    };

/**
 * The points program; points are digit strings. `off`: closed and nothing is left to tell, so there is
 * no card. A null sum of points is held back: it is of 1 to 4 customers.
 */
export type PointsProgramKpis =
  | { readonly status: 'off' }
  | {
      readonly status: 'not-enough-data';
      readonly name: string | null;
      /** False: the program is closed. */
      readonly open: boolean;
      /** No member at all; else there are 1 to 4. */
      readonly none: boolean;
      readonly minimum: number;
    }
  | {
      readonly status: 'available';
      /** What buyers call the points. */
      readonly name: string | null;
      /** False: the program is closed, and these are the figures of before. */
      readonly open: boolean;
      /** In the period. */
      readonly given: string | null;
      readonly used: string | null;
      readonly usedBp: number | null;
      /** Now, like all that follow; as in the points report. */
      readonly owed: {
        readonly points: string;
        /** Null while no reward in force gives money. */
        readonly amount: KpiMoney | null;
        /** At the warning level or above; null when that cannot be said. */
        readonly passed: boolean | null;
      } | null;
      readonly pending: string | null;
      /** Null while no points end. */
      readonly ending: {
        readonly days: number;
        readonly members: number;
        readonly points: string | null;
      } | null;
      readonly members: number;
      /** By plan of the buyers' club; null: not told. */
      readonly levels:
        | readonly {
            readonly programId: string;
            readonly programName: string;
            readonly name: string;
            readonly members: number;
          }[]
        | null;
      readonly withoutLevel: number | null;
    };

export interface AbandonedCartsKpis {
  readonly status: 'available' | 'not-enough-data';
  readonly minimum?: number;
  /** A level on `asOfDay` (untouched 24h+), not a sum over the period. */
  readonly carts?: number;
  /** Approximate (prices when the items were added); null with mixed currencies. */
  readonly approximateValue?: KpiMoney | null;
  readonly asOfDay?: string;
  readonly change?: KpiDelta;
  readonly recordedDays: number;
  readonly periodDays: number;
}

export interface ReviewsKpis {
  /** `off`: reviews are switched off in the Market (not an error). */
  readonly status: 'available' | 'not-enough-data' | 'off';
  readonly minimum?: number;
  readonly reviews?: number;
  readonly reviewsChange?: KpiDelta;
  /** Hundredths of a star: 433 is 4.33. */
  readonly averageTimes100?: number;
  readonly averageChangeTimes100?: KpiDelta;
  /** Reviews of 1, 2, 3, 4 and 5 stars. */
  readonly histogram?: readonly number[];
  readonly lowStarShareBp?: number;
  readonly lowStarShareChange?: KpiDelta;
}

/** One group of the guest sign-up form's comparison test. Null: hidden, or not to be worked out. */
export interface GuestSignUpGroupKpis {
  readonly guests: number;
  readonly accounts: number | null;
  readonly accountRateBp: number | null;
  readonly ordered: number | null;
  readonly orderRateBp: number | null;
}

export interface GuestSignUpsKpis {
  readonly status: 'available' | 'no-data';
  /** The UTC days read, both included. */
  readonly from: string;
  readonly to: string;
  readonly withForm?: GuestSignUpGroupKpis;
  readonly withoutForm?: GuestSignUpGroupKpis;
  /** Both groups have `minimumGuests`. No verdict: a person compares them. */
  readonly enoughGuests?: boolean;
  readonly minimumGuests?: number;
}

/**
 * The courier deliveries of the orders paid in the period (delivery cost report). Only those whose
 * cost is known are in the amounts; the rest are counted in `notInResult`, never as zero.
 */
export interface DeliveryCostsKpis {
  readonly deliveries: number;
  /** What buyers paid less what couriers cost: a gross margin, GST included; negative is a loss. */
  readonly result: KpiMoney;
  readonly previousResult: KpiMoney;
  /** 0: the period before has nothing to compare with ("n/a"). */
  readonly previousDeliveries: number;
  /** After free delivery and refunds. */
  readonly buyersPaid: KpiMoney;
  readonly courierCost: KpiMoney;
  readonly freeDelivery: KpiMoney;
  readonly freeDeliveries: number;
  /** Null with no delivery. */
  readonly averageCost: KpiMoney | null;
  readonly notInResult: {
    readonly waiting: number;
    readonly unknown: number;
    readonly notRecorded: number;
    /** Closed before a courier was booked: there was no delivery, so the card does not say it. */
    readonly notCounted: number;
  };
  readonly history: {
    /** False while older deliveries are still being added. */
    readonly finished: boolean;
    /** The first complete Market day while not finished; null when not started. */
    readonly completeFrom: string | null;
  };
  /** Open deliveries over the cost cap now, whatever the period; null without the orders key. */
  readonly costsToCheck: HealthCount | null;
}

/** The 30 days a reviews section covers (Market days, both ends included). */
export interface ReviewsWindow {
  readonly current: { readonly from: string; readonly to: string };
  readonly previous: { readonly from: string; readonly to: string };
}

/**
 * "Analytics highlights": one figure of each Analytics page and the one before it. Null where the
 * viewer lacks a key of that figure; one that failed is `error` alone.
 */
export interface AnalyticsHighlights {
  readonly sales: KpiSection<
    | { readonly status: 'not-enough-data'; readonly orders: number; readonly minimum: number }
    | {
        readonly status: 'available';
        readonly categoryId: string;
        /** Null: a category that is not known. */
        readonly name: string | null;
        readonly salesWithTax: KpiMoney;
        /** Of the sales of every category. */
        readonly shareBp: number;
        /** The share the same category had in the period before. */
        readonly previousShareBp: number | null;
        readonly change: KpiDelta;
      }
  > | null;
  readonly orders: KpiSection<{
    readonly shipped: number;
    readonly onTimeRateBp: number | null;
    readonly previousOnTimeRateBp: number | null;
    readonly change: KpiDelta;
  }> | null;
  readonly deliveryCosts: KpiSection<
    Pick<
      DeliveryCostsKpis,
      'result' | 'deliveries' | 'previousResult' | 'previousDeliveries' | 'history'
    >
  > | null;
  readonly sellers: KpiSection<{
    readonly sellersWithOrders: number;
    readonly previousSellersWithOrders: number;
    readonly change: KpiDelta;
  }> | null;
  /** Now, whatever the period. */
  readonly catalogue: KpiSection<{
    readonly active: number;
    readonly outOfStock: number;
    readonly outOfStockRateBp: number | null;
  }> | null;
  readonly customers: KpiSection<
    | { readonly status: 'not-enough-data'; readonly minimum: number }
    | {
        readonly status: 'available';
        /** Of the customers who viewed a product; null when fewer than five paid. */
        readonly paidRateBp: number | null;
        readonly previousPaidRateBp: number | null;
        readonly change: KpiDelta;
      }
  > | null;
  /** Marketing cost: every discount, coupons too. */
  readonly marketing: KpiSection<
    | { readonly status: 'not-enough-data'; readonly orders: number; readonly minimum: number }
    | {
        readonly status: 'available';
        readonly orders: number;
        readonly amount: KpiMoney;
        /** Absent: too few orders in the period before to tell. */
        readonly previousAmount?: KpiMoney;
        readonly change: KpiDelta;
      }
  > | null;
  readonly finance: KpiSection<{
    readonly disputes: number;
    readonly paidSellerOrders: number;
    readonly disputeRateBp: number | null;
    readonly previousDisputeRateBp: number | null;
    readonly change: KpiDelta;
  }> | null;
  /** Mondapac's own GST of the period; its income of 12 months while it is not registered. */
  readonly tax?: KpiSection<{
    readonly status: 'registered' | 'not-registered' | 'unknown';
    readonly history: 'complete' | 'running' | 'failed' | null;
    /** Negative: a refund is due. Null when the page has no total either. */
    readonly toPay: KpiMoney | null;
    /** GST on sales after refunds, and GST claimed back on costs; null: not known. */
    readonly collected: KpiMoney | null;
    readonly paid: KpiMoney | null;
    readonly incomplete: boolean;
    /** Rows that wait for the tax adviser; with 0 a tax is not on record. */
    readonly waiting: number;
    /** The amounts such a row belongs to. */
    readonly waitingSides: readonly ('collected' | 'paid')[];
    readonly income: KpiMoney | null;
    readonly limit: KpiMoney | null;
    readonly limitState: 'below' | 'near' | 'over' | null;
  }> | null;
}

export interface AdminKpis {
  readonly generatedAt: string;
  readonly periodId: KpiPeriod | 'custom';
  readonly period: {
    readonly id: KpiPeriod | 'custom';
    readonly current: { readonly from: string; readonly to: string };
    readonly previous: { readonly from: string; readonly to: string };
  } | null;
  readonly operations: KpiSection<OperationsKpis> | null;
  readonly finance: KpiSection<FinanceKpis> | null;
  /** Read only by name; one of the two at most ({@link netRevenueSections}). */
  readonly netRevenue?: KpiSection<NetRevenueKpis> | null;
  readonly commission?: KpiSection<CommissionKpis> | null;
  readonly ordersByStatus: KpiSection<OrdersByStatusKpis> | null;
  // Phase 2 sections: optional so an answer of an older API reads as "left out".
  readonly ordersByState?: KpiSection<OrdersByStateKpis> | null;
  readonly marketTarget?: KpiSection<MarketTargetKpis> | null;
  readonly shoppingFunnel?: KpiSection<ShoppingFunnelKpis> | null;
  readonly zeroResultSearches?: KpiSection<ZeroResultSearchesKpis> | null;
  readonly discountCost?: KpiSection<DiscountCostKpis> | null;
  readonly newBuyers?: KpiSection<NewBuyersKpis> | null;
  readonly runningDiscounts?: KpiSection<RunningDiscountsKpis> | null;
  readonly coupons?: KpiSection<CouponsKpis> | null;
  readonly campaignLinkSales?: KpiSection<CampaignLinkSalesKpis> | null;
  readonly friendReferrals?: KpiSection<FriendReferralsKpis> | null;
  readonly shopReferrals?: KpiSection<ShopReferralsKpis> | null;
  /** Read only by name. */
  readonly pointsProgram?: KpiSection<PointsProgramKpis> | null;
  readonly abandonedCarts?: KpiSection<AbandonedCartsKpis> | null;
  readonly sellerSignUps?: KpiSection<SellerSignUpsKpis> | null;
  /** Always the last 30 Market days, whatever period the page shows. */
  readonly reviews?: (KpiSection<ReviewsKpis> & { readonly period?: ReviewsWindow }) | null;
  /** Read only by name; over its own 12 weeks, whatever period the page shows. */
  readonly guestSignUps?: KpiSection<GuestSignUpsKpis> | null;
  readonly deliveryCosts?: KpiSection<DeliveryCostsKpis> | null;
  readonly topSellers: KpiSection<TopSellersKpis> | null;
  readonly topCategories: KpiSection<TopCategoriesKpis> | null;
  /** Null when the viewer holds none of the keys of its numbers. */
  readonly health: MarketHealth | null;
  /** Null, or left out by an older API, unless a highlight was asked for by name. */
  readonly highlights?: AnalyticsHighlights | null;
}

/** The KPI read as the page passes it: null when the session holds no key of it, or it is refused. */
export type KpiAnswer =
  { readonly kind: 'ok'; readonly value: AdminKpis } | { readonly kind: 'error' };
/** `invalid`: the range was refused (a 400 `validation.failed`); the fields say which. */
export type KpiResult =
  | KpiAnswer
  | {
      readonly kind: 'invalid';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };
export type AdminKpiSource = KpiResult | null | Promise<KpiResult | null>;
