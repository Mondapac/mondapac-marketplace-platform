import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ChangeReviewValues } from '../../../platform/change-review/change-review';
import {
  COMMISSION_PAYOUTS_PAYOUT_TERMS_EDIT,
  COMMISSION_PAYOUTS_RATE_EDIT,
} from '../contracts/permissions';
import { isRateBps } from '../domain/commission';
import { coursesWith, differencesInUse } from '../domain/category-difference';
import type { DatedValue } from '../domain/market-commission';
import { isPayoutSetting, PAYOUT_SETTINGS, type NumberRange } from '../domain/payout-settings';
import {
  isSellerSetting,
  SELLER_RATE_SETTING,
  sellerRangeOf,
  type SellerSetting,
  type SellerSettingVersion,
} from '../domain/seller-setting';
import type { MarketCommissionReader } from './market-commission-reader';
import { COMMISSION_RATE_SUBJECT_KIND, PAYOUT_TERMS_SUBJECT_KIND } from './money-review';
import type { PayoutTermsResolver } from './payout-terms-resolver';

// The two groups of a seller's own dated values (ADR-0077): the payout terms and the commission rate. They
// share the table and the flow. Each has its own permission, two-step code and kind of review, and an
// action of one group never reads or changes a value of the other.

/** The values of a review read back. */
export interface ReviewedValue {
  readonly setting: SellerSetting;
  readonly number: number | null;
  readonly versionId: string | null;
}

export interface SellerSettingScope {
  /** In the page's order. */
  readonly settings: readonly SellerSetting[];
  /** The step-up action, which is also the key of the permission to change them. */
  readonly stepUp: string;
  readonly subjectKind: string;
  readonly unavailable:
    'commission-payouts.terms-unavailable' | 'commission-payouts.rate-unavailable';
  /** What one setting of one seller is called in System requests. */
  subjectOf(version: Pick<SellerSettingVersion, 'sellerId' | 'setting'>): string;
  /** One value as a reviewer sees it; a null number: the Market's value. */
  reviewed(setting: SellerSetting, number: number | null, currency: string): ChangeReviewValues;
  /** The values of a request read back; null: not of this form. */
  readReviewed(value: ChangeReviewValues): ReviewedValue | null;
}

const versionIdIn = ({ id }: ChangeReviewValues): string | null =>
  typeof id === 'string' ? id : null;

/** Subject `<seller id>:<setting>`; a smallest payout is counted in the currency. */
export const PAYOUT_TERMS_SCOPE: SellerSettingScope = {
  settings: PAYOUT_SETTINGS,
  stepUp: COMMISSION_PAYOUTS_PAYOUT_TERMS_EDIT.key,
  subjectKind: PAYOUT_TERMS_SUBJECT_KIND,
  unavailable: 'commission-payouts.terms-unavailable',
  subjectOf: ({ sellerId, setting }) => `${sellerId}:${setting}`,
  reviewed: (setting, number, currency) => ({ setting, number, currency }),
  readReviewed(value) {
    const { setting, number } = value;
    if (!isPayoutSetting(setting) || (number !== null && typeof number !== 'number')) return null;
    return { setting, number, versionId: versionIdIn(value) };
  },
};

/** Subject: the seller's id. */
export const COMMISSION_RATE_SCOPE: SellerSettingScope = {
  settings: [SELLER_RATE_SETTING],
  stepUp: COMMISSION_PAYOUTS_RATE_EDIT.key,
  subjectKind: COMMISSION_RATE_SUBJECT_KIND,
  unavailable: 'commission-payouts.rate-unavailable',
  subjectOf: ({ sellerId }) => sellerId,
  reviewed: (_setting, rateBps) => ({ rateBps }),
  readReviewed(value) {
    const { rateBps } = value;
    if (rateBps !== null && !isRateBps(rateBps)) return null;
    return { setting: SELLER_RATE_SETTING, number: rateBps, versionId: versionIdIn(value) };
  },
};

/** The setting an admin names, when it is one of the group. */
export const settingIn = (
  { settings }: SellerSettingScope,
  value: unknown,
): SellerSetting | null => (isSellerSetting(value) && settings.includes(value) ? value : null);

/** What the Market has for a setting: every value in force or planned, and the numbers it allows. */
export interface MarketCourse {
  readonly values: readonly DatedValue<number>[];
  /** The same with each difference of a category (the commission rate only): what it is there. */
  readonly others: readonly (readonly DatedValue<number>[])[];
  readonly range: NumberRange;
}

/**
 * The Market's own values of some settings, in the open unit. Null: the Market has none, or an unusable
 * one, and nothing may be decided on it. `now`: a difference of a category that has ended counts no more.
 */
export async function marketCourses(
  deps: {
    readonly marketCommission: Pick<MarketCommissionReader, 'read' | 'differences'>;
    readonly terms: Pick<PayoutTermsResolver, 'marketNumbers'>;
  },
  market: MarketContext,
  settings: readonly SellerSetting[],
  now: Temporal.Instant,
): Promise<((setting: SellerSetting) => MarketCourse) | null> {
  const commission = settings.includes(SELLER_RATE_SETTING)
    ? await deps.marketCommission.read(market)
    : null;
  const differences =
    commission === null
      ? []
      : differencesInUse(await deps.marketCommission.differences(market), now);
  const terms = settings.some(isPayoutSetting) ? await deps.terms.marketNumbers(market) : null;
  const known = settings.every((setting) =>
    isPayoutSetting(setting) ? terms !== null : commission !== null,
  );
  if (!known) return null;
  return (setting) => {
    const range = sellerRangeOf(setting, terms?.config.minimumMinorCap ?? 0);
    const values = isPayoutSetting(setting) ? terms?.general[setting] : commission?.generalRate;
    if (values === undefined) throw new Error('commission-payouts.seller-setting-invalid');
    const others = isPayoutSetting(setting) ? [] : coursesWith(values, differences);
    return { values, others, range };
  };
}
