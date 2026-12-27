import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import type { PermissionKey } from '../../../platform/authz';
import { CATALOG_PRODUCT_VIEW } from '../../catalog';
import { CERTIFICATION_SELLER_CERTIFICATE_VIEW } from '../../certification';
import {
  COMMISSION_PAYOUTS_DISPUTE_VIEW,
  COMMISSION_PAYOUTS_SETTLEMENT_VIEW,
} from '../../commission-payouts';
import { SELLER_ACCESS_VIEW } from '../../identity';
import { LOYALTY_PROGRAM_VIEW } from '../../loyalty';
import { MARKETING_CAMPAIGN_VIEW, MARKETING_SELLER_REFERRAL_VIEW } from '../../marketing';
import { ORDERING_ORDER_VIEW } from '../../ordering';
import { PROMOTIONS_PROMOTION_MANAGE, PROMOTIONS_REFERRAL_VIEW } from '../../promotions';
import { REPORTING_DELIVERY_REPORT_VIEW, REPORTING_TAX_REPORT_VIEW } from '../../reporting';
import { REVIEWS_SETTINGS_VIEW } from '../../reviews';
import { SELLERS_SELLER_VIEW } from '../../sellers';
import { SETTINGS_MONTHLY_REVENUE_TARGET_VIEW } from '../../settings';
import { STOREFRONT_POPUP_READ } from '../../storefront';

/**
 * The closed set of names `GET dashboard/admin/kpis?sections=` takes, one for each field of the
 * answer (the numbers of `health` and
 * `highlights` one by one), with the keys each needs, all of them together. A
 * section whose keys the viewer does not hold is never read and answers null, also when asked by
 * name; its owner checks the same keys again. `delivery-costs` brings its count to check with it,
 * which also needs the orders key.
 */
export const ADMIN_KPI_SECTION_KEYS = {
  operations: [ORDERING_ORDER_VIEW.key],
  finance: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key],
  'orders-by-status': [ORDERING_ORDER_VIEW.key],
  'orders-by-state': [ORDERING_ORDER_VIEW.key],
  'market-target': [
    COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key,
    SETTINGS_MONTHLY_REVENUE_TARGET_VIEW.key,
  ],
  'shopping-funnel': [ORDERING_ORDER_VIEW.key],
  'zero-result-searches': [CATALOG_PRODUCT_VIEW.key],
  'discount-cost': [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key, PROMOTIONS_PROMOTION_MANAGE.key],
  'new-buyers': [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key, PROMOTIONS_PROMOTION_MANAGE.key],
  'running-discounts': [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key, PROMOTIONS_PROMOTION_MANAGE.key],
  // Its apology line also needs the key of the coupons list: promotions leaves it out without it.
  coupons: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key, PROMOTIONS_PROMOTION_MANAGE.key],
  'campaign-link-sales': [
    COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key,
    PROMOTIONS_PROMOTION_MANAGE.key,
    MARKETING_CAMPAIGN_VIEW.key,
  ],
  // The two halves of the Referrals card, each with the key of the page it opens.
  'friend-referrals': [
    COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key,
    PROMOTIONS_PROMOTION_MANAGE.key,
    PROMOTIONS_REFERRAL_VIEW.key,
  ],
  'shop-referrals': [
    COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key,
    PROMOTIONS_PROMOTION_MANAGE.key,
    MARKETING_SELLER_REFERRAL_VIEW.key,
  ],
  // Read only by name: no dashboard card. The key of the points report.
  'points-program': [
    COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key,
    PROMOTIONS_PROMOTION_MANAGE.key,
    LOYALTY_PROGRAM_VIEW.key,
  ],
  'delivery-costs': [REPORTING_DELIVERY_REPORT_VIEW.key],
  // Every part of net revenue: seller ledger, delivery costs and promotion spend together. Read only
  // by name, like `commission`, which is what is left for a viewer without all three keys.
  'net-revenue': [
    COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key,
    REPORTING_DELIVERY_REPORT_VIEW.key,
    PROMOTIONS_PROMOTION_MANAGE.key,
  ],
  commission: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key],
  'abandoned-carts': [ORDERING_ORDER_VIEW.key],
  reviews: [REVIEWS_SETTINGS_VIEW.key],
  // First orders of the accounts, and the popup's numbers. Read only by name: no dashboard card.
  'guest-sign-ups': [ORDERING_ORDER_VIEW.key, STOREFRONT_POPUP_READ.key],
  // Counts of sign-ups, under the two keys of the Sellers list. Read only by name.
  'seller-sign-ups': [SELLERS_SELLER_VIEW.key, SELLER_ACCESS_VIEW.key],
  'top-sellers': [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key],
  'top-categories': [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key],
  // The numbers of `health`.
  'uncertified-listings': [CATALOG_PRODUCT_VIEW.key],
  'sellers-at-risk': [SELLERS_SELLER_VIEW.key],
  listings: [CATALOG_PRODUCT_VIEW.key],
  'certificates-expiring': [CERTIFICATION_SELLER_CERTIFICATE_VIEW.key],
  'payouts-on-hold': [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key],
  // Its denominator is the paid seller orders, so it needs their key too.
  'dispute-rate': [COMMISSION_PAYOUTS_DISPUTE_VIEW.key, ORDERING_ORDER_VIEW.key],
  // The dashboard's "Analytics highlights": one figure of each Analytics page, under the keys of
  // that figure. Read only by name.
  'highlight-sales': [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key],
  'highlight-orders': [ORDERING_ORDER_VIEW.key],
  'highlight-delivery-costs': [REPORTING_DELIVERY_REPORT_VIEW.key],
  'highlight-sellers': [ORDERING_ORDER_VIEW.key],
  'highlight-catalogue': [CATALOG_PRODUCT_VIEW.key],
  'highlight-customers': [ORDERING_ORDER_VIEW.key],
  'highlight-marketing': [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key, PROMOTIONS_PROMOTION_MANAGE.key],
  'highlight-finance': [COMMISSION_PAYOUTS_DISPUTE_VIEW.key, ORDERING_ORDER_VIEW.key],
  'highlight-tax': [REPORTING_TAX_REPORT_VIEW.key],
} as const satisfies Readonly<Record<string, readonly PermissionKey[]>>;

export type AdminKpiSectionName = keyof typeof ADMIN_KPI_SECTION_KEYS;

export const ADMIN_KPI_SECTIONS = Object.keys(
  ADMIN_KPI_SECTION_KEYS,
) as readonly AdminKpiSectionName[];

export const isHighlightSection = (name: AdminKpiSectionName): boolean =>
  name.startsWith('highlight-');

/** The sections a call without `sections` leaves out: the highlights, net revenue, the points program and the two sign-up results. */
export const isReadOnlyByName = (name: AdminKpiSectionName): boolean =>
  name === 'net-revenue' ||
  name === 'commission' ||
  name === 'guest-sign-ups' ||
  name === 'points-program' ||
  name === 'seller-sign-ups' ||
  isHighlightSection(name);

/** Why a `sections` list is refused (the `details.fields` shape of a 400). */
export interface SectionsRefusal {
  readonly path: 'sections';
  readonly code: 'format' | 'required' | 'enum' | 'duplicate';
}

const isSectionName = (name: string): name is AdminKpiSectionName =>
  Object.hasOwn(ADMIN_KPI_SECTION_KEYS, name);

/**
 * The `sections` query: a comma list of {@link ADMIN_KPI_SECTIONS}. Left out: null, every section
 * but those read only by name ({@link isReadOnlyByName}).
 * Refused, with one code: not one text (`format`, the parameter given twice), an empty name
 * (`required`), a name not in the set (`enum`), a name given twice (`duplicate`).
 */
export function parseSectionsQuery(
  value: unknown,
): Result<ReadonlySet<AdminKpiSectionName> | null, SectionsRefusal> {
  if (value === undefined) return ok(null);
  if (typeof value !== 'string') return err({ path: 'sections', code: 'format' });
  const names = new Set<AdminKpiSectionName>();
  for (const name of value.split(',')) {
    if (name === '') return err({ path: 'sections', code: 'required' });
    if (!isSectionName(name)) return err({ path: 'sections', code: 'enum' });
    if (names.has(name)) return err({ path: 'sections', code: 'duplicate' });
    names.add(name);
  }
  return ok(names);
}
