import type { WeeklyHours } from '@mondapac/ui';
import { listText } from '../shared/intl.ts';
import {
  GOODS_FIELDS,
  goodsKindOf,
  isPointsReward,
  type PromotionTerms,
  type Reward,
} from './types.ts';

/** The names a rule uses, null for what is not read: it then says how many there are. */
export interface RuleNames {
  /** The first of the goods the promotion is for. */
  readonly goods: readonly string[] | null;
  /** The customer group the promotion is for. */
  readonly group: string | null;
  /** The free product of a gift with purchase. */
  readonly gift?: string | null;
}

/** What the words need: the translator of `promotions.rule`, and how money and percents read. */
export interface RuleWords {
  readonly t: (key: string, values?: Record<string, string | number>) => string;
  readonly money: (minor: string) => string;
  /** Basis points as a percent ("12.5%"). */
  readonly percent: (bps: number) => string;
  /** The hours and weekdays, with whose clock they are on. */
  readonly hours: (hours: WeeklyHours) => string;
  /** A calendar date (`YYYY-MM-DD`). */
  readonly day: (date: string) => string;
  readonly names?: RuleNames;
  /** The page's own, for the lists of names. */
  readonly locale: string;
}

const isWhole = (reward: Reward): boolean => reward.kind === 'PERCENT' && reward.bps === 10_000;

/** "15% off" or "A$10.00 off". */
function off(reward: Reward, words: RuleWords): string {
  return words.t('off', {
    amount:
      reward.kind === 'PERCENT'
        ? words.percent(reward.bps ?? 0)
        : words.money(reward.amountMinor ?? '0'),
  });
}

/**
 * What a cart discount takes money off. A store's own never reaches the products of another store,
 * and one for chosen goods never the rest of the cart.
 */
const scopeOf = (promotion: PromotionTerms): 'chosen' | 'store' | 'cart' =>
  goodsKindOf(promotion) !== null ? 'chosen' : promotion.seller !== null ? 'store' : 'cart';

/** The values of a sentence that names a customer group. */
const groupOf = ({ names }: RuleWords): { readonly named: string; readonly group: string } =>
  names === undefined || names.group === null
    ? { named: 'no', group: '' }
    : { named: 'yes', group: names.group };

/** The goods a promotion is for: by name where the names were read, else how many. */
export function goodsWords(promotion: PromotionTerms, { t, names, locale }: RuleWords): string {
  const kind = goodsKindOf(promotion);
  if (kind === null) return t(promotion.seller === null ? 'goods.ALL' : 'goods.STORE');
  const count = promotion[GOODS_FIELDS[kind]].length;
  const goods = names?.goods ?? null;
  if (goods === null) return t(`goods.${kind}`, { count });
  const listed = listText(goods, locale);
  const more = count - goods.length;
  return t(`goods-named.${kind}`, {
    count,
    names: more > 0 ? t('goods-named.more', { names: listed, more }) : listed,
  });
}

/**
 * What a promotion does, in plain words: one sentence, or one per tier. The limits and who it is
 * for are the rows under it ({@link ruleRows}).
 */
export function ruleSentences(promotion: PromotionTerms, words: RuleWords): readonly string[] {
  const { t, money, percent } = words;
  const { reward } = promotion;
  const discount = off(reward, words);
  const scope = scopeOf(promotion);
  // A code may be for the members of one customer group only.
  const forGroup = promotion.segment?.kind === 'MANUAL_GROUP' ? '-group' : '';
  const group = groupOf(words);
  switch (promotion.type) {
    case 'SELLER_SALE':
      return [t('sale', { discount })];
    case 'CART_CODE':
      return [t(`code${forGroup}`, { discount, scope, code: promotion.code ?? '', ...group })];
    case 'FREE_SHIPPING':
      return [isWhole(reward) ? t('free-delivery') : t('delivery', { discount })];
    case 'CO_FUNDED_CAMPAIGN':
      return [t('campaign', { discount })];
    case 'TIERED_CART':
      return promotion.tiers.map((tier) =>
        t('tier', {
          discount: off(tier.reward, words),
          scope,
          threshold: money(tier.thresholdMinor),
        }),
      );
    case 'BUY_X_GET_Y': {
      const counts = { buy: promotion.buyQty ?? 0, get: promotion.getQty ?? 0 };
      return [isWhole(reward) ? t('buy-get-free', counts) : t('buy-get', { ...counts, discount })];
    }
    case 'MULTI_BUY':
      return [
        t('multi-buy', {
          count: promotion.groupQty ?? 0,
          price: money(reward.amountMinor ?? '0'),
        }),
      ];
    case 'BUNDLE':
      return [t('bundle', { discount, count: promotion.bundleItems.length })];
    case 'FLASH_SALE':
      return [t('flash', { discount, count: promotion.flash?.unitLimit ?? 0 })];
    case 'BATCH_CODE':
      if (isPointsReward(promotion.type, promotion.budgetMinor)) return [t('points-reward')];
      return [t(`batch-code${forGroup}`, { discount, scope, ...group })];
    case 'CUSTOMER_GROUP':
      return [
        t(`segment.${promotion.segment?.kind ?? 'MANUAL_GROUP'}`, {
          discount,
          ...group,
          days: promotion.segment?.minDaysSinceLastOrder ?? 0,
        }),
      ];
    case 'STORE_FOLLOWER':
      return [t('follower', { discount })];
    case 'REFERRAL':
      return [
        t('referral', {
          referrer: money(reward.amountMinor ?? '0'),
          friend: money(promotion.refereeRewardMinor ?? '0'),
        }),
      ];
    case 'CASHBACK':
      return [t('cashback', { percent: percent(reward.bps ?? 0) })];
    case 'GIFT_WITH_PURCHASE':
      return [
        t('gift', {
          spend: money(promotion.minSpendMinor ?? '0'),
          count: promotion.getQty ?? 0,
        }),
      ];
    default:
      return [t('cart', { discount, scope })];
  }
}

export interface RuleRow {
  readonly key: string;
  readonly value: string;
}

/** Who a promotion is for and its limits, as label and value; only the ones that say something. */
export function ruleRows(promotion: PromotionTerms, words: RuleWords): readonly RuleRow[] {
  const { t, money, percent, locale } = words;
  const rows: RuleRow[] = [];
  const add = (key: string, value: string) => rows.push({ key, value });
  // Each coupon made from points has its own terms: only what holds for all of them is said.
  if (isPointsReward(promotion.type, promotion.budgetMinor)) {
    add('who-pays', t('pays-platform'));
    return rows;
  }
  const packDate = promotion.flash?.packDate ?? null;
  if (packDate !== null) add(packDate.kind, words.day(packDate.date));
  if (promotion.hours !== null) add('hours', words.hours(promotion.hours));
  if (promotion.type === 'GIFT_WITH_PURCHASE') {
    const gift = words.names?.gift ?? null;
    if (gift !== null) add('gift', gift);
    add('gift-price', money(promotion.reward.amountMinor ?? '0'));
  }
  if (promotion.minSpendMinor !== null) add('min-spend', money(promotion.minSpendMinor));
  if (promotion.capMinor !== null) add('cap', money(promotion.capMinor));
  if (promotion.maxPerOrderMinor !== null) add('max-per-order', money(promotion.maxPerOrderMinor));
  if (promotion.maxRepeatsPerOrder !== null) {
    add('max-repeats', t('count', { count: promotion.maxRepeatsPerOrder }));
  }
  add('products', goodsWords(promotion, words));
  if (promotion.seller === null) {
    add('sellers', t('sellers', { count: promotion.sellerIds.length }));
  }
  add('zones', promotion.zones.length === 0 ? t('any-zone') : listText(promotion.zones, locale));
  add(
    'total-uses',
    promotion.maxTotalUses === null ? t('no-limit') : t('count', { count: promotion.maxTotalUses }),
  );
  add(
    'uses-per-customer',
    promotion.maxUsesPerCustomer === null
      ? t('no-limit')
      : t('count', { count: promotion.maxUsesPerCustomer }),
  );
  add('combines', t(promotion.combinable ? 'combines-yes' : 'combines-no'));
  add(
    'who-pays',
    promotion.funding === 'CO_FUNDED'
      ? t('pays-shared', {
          platform: percent(promotion.platformSplitBps ?? 0),
          sellers: percent(10_000 - (promotion.platformSplitBps ?? 0)),
        })
      : t(promotion.funding === 'SELLER' ? 'pays-seller' : 'pays-platform'),
  );
  return rows;
}
