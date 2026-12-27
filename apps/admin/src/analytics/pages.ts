import { permits, type IconName, type NavItem } from '@mondapac/ui';
import { periodQuery, type PeriodSelection } from '../dashboard/kpi-range.ts';
import {
  KPI_CATALOG_PERMISSION,
  KPI_DELIVERY_COSTS_PERMISSION,
  KPI_MONEY_PERMISSION,
  KPI_ORDERS_PERMISSION,
  KPI_CAMPAIGNS_PERMISSION,
  KPI_FRIEND_REFERRALS_PERMISSION,
  KPI_POINTS_PERMISSION,
  KPI_PROMOTIONS_PERMISSION,
  KPI_POPUPS_PERMISSION,
  KPI_REVIEWS_PERMISSION,
  KPI_SELLERS_PERMISSION,
  KPI_TARGET_PERMISSION,
  KPI_SHOP_REFERRALS_PERMISSION,
  SELLER_ACCESS_PERMISSION,
} from '../dashboard/kpi-types.ts';
import { TAX_REPORT_PERMISSION } from './tax/types.ts';

// The pages of the Analytics section: the one list the menu, the command palette and each page's
// own server check read, so the three always agree. A page opens when at least one of its cards
// would show; each card keeps its own key, which the API checks again. A page that is not built yet
// is `ready: false` and is nowhere in the panel: the PR that builds it changes that one word.

export type AnalyticsPageId =
  | 'sales'
  | 'orders'
  | 'delivery-costs'
  | 'sellers'
  | 'seller-map'
  | 'catalogue'
  | 'customers'
  | 'marketing'
  | 'finance'
  | 'tax';

/** What opens a card: one key, or keys that are only enough together. */
export type CardRule = string | { readonly allOf: readonly string[] };

export interface AnalyticsPage {
  readonly id: AnalyticsPageId;
  readonly icon: IconName;
  /** What opens each card of the page, by card. */
  readonly cards: Readonly<Record<string, CardRule>>;
  /** The card whose figure stands for the page in the dashboard's Analytics highlights; a page may have none. */
  readonly highlight?: string;
  readonly ready: boolean;
}

export const ANALYTICS_GROUP = 'analytics';

const money = KPI_MONEY_PERMISSION;
const orders = KPI_ORDERS_PERMISSION;

/** In menu order. */
export const ANALYTICS_PAGES: readonly AnalyticsPage[] = [
  {
    id: 'sales',
    icon: 'chart',
    cards: {
      gmv: money,
      'average-order': money,
      refunded: money,
      'seller-orders': orders,
      // Without the money key its orders line still shows (the orders key).
      'revenue-analytics': money,
      'monthly-target': { allOf: [money, KPI_TARGET_PERMISSION] },
      'sales-by-category': money,
    },
    highlight: 'sales-by-category',
    ready: true,
  },
  {
    id: 'orders',
    icon: 'clipboard',
    cards: { orders },
    highlight: 'orders',
    ready: true,
  },
  {
    id: 'delivery-costs',
    icon: 'package',
    cards: {
      report: KPI_DELIVERY_COSTS_PERMISSION,
      'costs-to-check': { allOf: [KPI_DELIVERY_COSTS_PERMISSION, orders] },
    },
    highlight: 'report',
    ready: true,
  },
  {
    id: 'sellers',
    icon: 'store',
    cards: {
      'with-orders': orders,
      'gmv-per-seller': { allOf: [money, orders] },
      'top-sellers': money,
      'access-state': { allOf: [SELLER_ACCESS_PERMISSION, KPI_SELLERS_PERMISSION] },
      'at-risk': KPI_SELLERS_PERMISSION,
      'sign-ups': { allOf: [SELLER_ACCESS_PERMISSION, KPI_SELLERS_PERMISSION] },
    },
    highlight: 'with-orders',
    ready: true,
  },
  {
    id: 'seller-map',
    icon: 'map-pin',
    cards: { map: { allOf: [KPI_SELLERS_PERMISSION, SELLER_ACCESS_PERMISSION] } },
    ready: true,
  },
  {
    id: 'catalogue',
    icon: 'layout',
    cards: {
      listings: KPI_CATALOG_PERMISSION,
      searches: KPI_CATALOG_PERMISSION,
      'certificates-expiring': 'certification.seller-certificate.view',
    },
    highlight: 'listings',
    ready: true,
  },
  {
    id: 'customers',
    icon: 'users',
    cards: {
      funnel: orders,
      'abandoned-carts': orders,
      reviews: KPI_REVIEWS_PERMISSION,
      'guest-sign-ups': { allOf: [orders, KPI_POPUPS_PERMISSION] },
    },
    highlight: 'funnel',
    ready: true,
  },
  {
    id: 'marketing',
    icon: 'tag',
    cards: {
      'discount-cost': { allOf: [money, KPI_PROMOTIONS_PERMISSION] },
      'new-buyers': { allOf: [money, KPI_PROMOTIONS_PERMISSION] },
      'running-discounts': { allOf: [money, KPI_PROMOTIONS_PERMISSION] },
      coupons: { allOf: [money, KPI_PROMOTIONS_PERMISSION] },
      'campaign-link-sales': {
        allOf: [money, KPI_PROMOTIONS_PERMISSION, KPI_CAMPAIGNS_PERMISSION],
      },
      'friend-referrals': {
        allOf: [money, KPI_PROMOTIONS_PERMISSION, KPI_FRIEND_REFERRALS_PERMISSION],
      },
      'shop-referrals': {
        allOf: [money, KPI_PROMOTIONS_PERMISSION, KPI_SHOP_REFERRALS_PERMISSION],
      },
      'points-program': { allOf: [money, KPI_PROMOTIONS_PERMISSION, KPI_POINTS_PERMISSION] },
    },
    highlight: 'discount-cost',
    ready: true,
  },
  {
    id: 'finance',
    icon: 'wallet',
    cards: {
      'net-revenue': money,
      'payouts-on-hold': money,
      'dispute-rate': { allOf: ['commission-payouts.dispute.view', orders] },
    },
    highlight: 'dispute-rate',
    ready: true,
  },
  {
    id: 'tax',
    icon: 'receipt',
    cards: { report: TAX_REPORT_PERMISSION },
    highlight: 'report',
    ready: true,
  },
];

export function analyticsPage(id: AnalyticsPageId): AnalyticsPage {
  const page = ANALYTICS_PAGES.find((candidate) => candidate.id === id);
  if (page === undefined) throw new Error(`No Analytics page ${id}`);
  return page;
}

/** The id of a page's menu item. */
export const analyticsNavId = (id: AnalyticsPageId): string => `analytics-${id}`;

/** What opens a page, as a menu item says it: any one of its cards is enough. */
export function analyticsAccess(page: AnalyticsPage): Required<Pick<NavItem, 'anyOf' | 'allOf'>> {
  const rules = Object.values(page.cards);
  return {
    anyOf: [...new Set(rules.filter((rule) => typeof rule === 'string'))],
    allOf: rules.flatMap((rule) => (typeof rule === 'string' ? [] : [rule.allOf])),
  };
}

/** Whether the session sees at least one card of the page. The page asks this on the server. */
export const maySeeAnalyticsPage = (
  id: AnalyticsPageId,
  permissionKeys: readonly string[],
): boolean => {
  const { anyOf, allOf } = analyticsAccess(analyticsPage(id));
  return permits(anyOf, new Set(permissionKeys), allOf);
};

/** Whether the session sees this card of the page: the rule the API checks again. */
export const maySeeCard = (
  id: AnalyticsPageId,
  card: string,
  permissionKeys: readonly string[],
): boolean => {
  const rule = analyticsPage(id).cards[card];
  if (rule === undefined) throw new Error(`No card ${card} on Analytics page ${id}`);
  return (typeof rule === 'string' ? [rule] : rule.allOf).every((key) =>
    permissionKeys.includes(key),
  );
};

/** The pages with a figure in the dashboard's highlights. */
export type HighlightPageId = Exclude<AnalyticsPageId, 'seller-map'>;
export type HighlightPage = AnalyticsPage & {
  readonly id: HighlightPageId;
  readonly highlight: string;
};

/** The pages the session sees in the dashboard's highlights: by the key of the figure, not of the page. */
export const highlightPages = (permissionKeys: readonly string[]): readonly HighlightPage[] =>
  ANALYTICS_PAGES.filter(
    (page): page is HighlightPage =>
      page.ready &&
      page.highlight !== undefined &&
      maySeeCard(page.id, page.highlight, permissionKeys),
  );

/** The address of a page, on a period or range when one is given. */
export const analyticsHref = (id: AnalyticsPageId, selection?: PeriodSelection<string>): string =>
  `/analytics/${id}${selection === undefined ? '' : `?${periodQuery(selection).toString()}`}`;

/** The menu items of the pages that are built, in menu order. */
export const analyticsNavItems = (
  pages: readonly AnalyticsPage[] = ANALYTICS_PAGES,
): readonly NavItem[] =>
  pages
    .filter((page) => page.ready)
    .map((page) => ({
      id: analyticsNavId(page.id),
      icon: page.icon,
      labelKey: `nav.analytics.${page.id}`,
      // Alone in the palette "Sales" would read like the Sales group's own pages.
      paletteLabelKey: `nav.analytics-palette.${page.id}`,
      href: analyticsHref(page.id),
      group: ANALYTICS_GROUP,
      ...analyticsAccess(page),
    }));
