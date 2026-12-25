import type { WeeklyHours } from '@mondapac/ui';
import { typeOfTerms, type DiscountTerms, type Reward } from './types.ts';

/** What the words need: the translator of `discounts.rule`, and how money and percents read. */
export interface RuleWords {
  readonly t: (key: string, values?: Record<string, string | number>) => string;
  readonly money: (minor: string) => string;
  /** Basis points as a percent ("12.5%"). */
  readonly percent: (bps: number) => string;
  /** The hours and weekdays, with whose clock they are on. */
  readonly hours: (hours: WeeklyHours) => string;
  /** A calendar day `YYYY-MM-DD` in the reader's words. */
  readonly day: (date: string) => string;
}

/** "15% off" or "$10.00 off". */
const off = (reward: Reward, words: RuleWords): string =>
  words.t('off', {
    amount:
      reward.kind === 'PERCENT'
        ? words.percent(reward.bps ?? 0)
        : words.money(reward.amountMinor ?? '0'),
  });

/** What a discount does, in one plain sentence; its limits are the rows of {@link ruleRows}. */
export function ruleSentence(terms: DiscountTerms, words: RuleWords): string {
  const { t, money, percent } = words;
  const { reward } = terms;
  const discount = off(reward, words);
  switch (typeOfTerms(terms)) {
    case 'SELLER_SALE':
      return t('sale', { discount });
    case 'FLASH_SALE':
    case 'NEAR_EXPIRY_SALE':
      return t('flash', { discount, count: terms.flash?.unitLimit ?? 0 });
    case 'BUY_X_GET_Y': {
      const counts = { buy: terms.buyQty ?? 0, get: terms.getQty ?? 0 };
      return reward.kind === 'PERCENT' && reward.bps === 10_000
        ? t('buy-get-free', counts)
        : t('buy-get', { ...counts, discount });
    }
    case 'MULTI_BUY':
      return t('multi-buy', {
        count: terms.groupQty ?? 0,
        price: money(reward.amountMinor ?? '0'),
      });
    case 'BUNDLE': {
      const count = terms.bundleItems.length;
      const units = terms.bundleItems.reduce((sum, item) => sum + item.quantity, 0);
      return units === count
        ? t('bundle', { discount, count })
        : t('bundle-units', { discount, units, count });
    }
    case 'CART_CODE':
      return t('code', { discount, code: terms.code ?? '' });
    case 'GIFT_WITH_PURCHASE':
      return t('gift', { spend: money(terms.minSpendMinor ?? '0'), count: terms.getQty ?? 0 });
    case 'STORE_FOLLOWER':
      return t('follower', { discount });
    case 'NEW_CUSTOMERS':
      return t('new-customers', { discount });
    case 'RETURNING_CUSTOMERS':
      return t('returning-customers', {
        discount,
        days: terms.segment?.minDaysSinceLastOrder ?? 0,
      });
    case 'CUSTOMER_GROUP':
      return t('exclusive', { discount });
    case 'CASHBACK':
      return t('cashback', { percent: percent(reward.bps ?? 0) });
    default:
      return t('cart', { discount });
  }
}

/** Which goods a discount is for. */
function goodsOf(terms: DiscountTerms, t: RuleWords['t']): string {
  if (terms.categoryIds.length > 0) return t('categories', { count: terms.categoryIds.length });
  if (terms.brandIds.length > 0) return t('brands', { count: terms.brandIds.length });
  return t('products', { count: terms.productIds.length });
}

export interface RuleRow {
  readonly key: string;
  readonly value: string;
}

/** Who a discount is for and its limits, as label and value; only the ones that say something. */
export function ruleRows(terms: DiscountTerms, words: RuleWords): readonly RuleRow[] {
  const { t, money } = words;
  const count = (value: number | null) =>
    value === null ? t('no-limit') : t('count', { count: value });
  const packDate = terms.flash?.packDate ?? null;
  return [
    ...(packDate === null ? [] : [{ key: packDate.kind, value: words.day(packDate.date) }]),
    ...(terms.hours === null ? [] : [{ key: 'hours', value: words.hours(terms.hours) }]),
    ...(terms.type === 'BUNDLE' ? [] : [{ key: 'products', value: goodsOf(terms, t) }]),
    ...(terms.type === 'GIFT_WITH_PURCHASE'
      ? [{ key: 'gift-price', value: money(terms.reward.amountMinor ?? '0') }]
      : []),
    ...(terms.minSpendMinor === null
      ? []
      : [{ key: 'min-spend', value: money(terms.minSpendMinor) }]),
    ...(terms.capMinor === null ? [] : [{ key: 'cap', value: money(terms.capMinor) }]),
    ...(terms.maxPerOrderMinor === null
      ? []
      : [{ key: 'max-per-order', value: money(terms.maxPerOrderMinor) }]),
    ...(terms.maxRepeatsPerOrder === null
      ? []
      : [{ key: 'max-repeats', value: count(terms.maxRepeatsPerOrder) }]),
    { key: 'total-uses', value: count(terms.maxTotalUses) },
    { key: 'uses-per-customer', value: count(terms.maxUsesPerCustomer) },
    { key: 'combines', value: t(terms.combinable ? 'combines-yes' : 'combines-no') },
  ];
}
