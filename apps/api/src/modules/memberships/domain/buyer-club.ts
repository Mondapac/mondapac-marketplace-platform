import { minorUnitExponent } from '@mondapac/shared-kernel';
import type { BenefitKey } from './library/benefits';
import type { ConditionKey } from './library/conditions';
import { NO_CONDITIONS, type DraftContent, type PlanOffer } from './version-content';

// The start of a Market's buyer club (membership plan v5.2 section 5): three drafts, for an admin to
// change and publish. The numbers are the owner's for the first Market (23 Dec 2026) and only a
// starting point elsewhere: the same numbers in the Market's own currency. Coupons join the Gold
// draft with the build phase that makes them work.

export const BUYER_CLUB_KEY = 'buyer-club';
export const BUYER_CLUB_NAME = 'Buyer club';

/** The days a level is counted over, and the days it lasts. */
const LEVEL_DAYS = 90;
const MIN_ORDER = 30;

interface Level {
  readonly spend: number;
  readonly orders: number;
}

export interface ClubPlan {
  readonly key: string;
  readonly draft: DraftContent;
}

/** Lowest first; the first is the default plan. Amounts are whole units of `currency`. */
export function buyerClubPlans(currency: string): readonly ClubPlan[] {
  const unit = 10 ** minorUnitExponent(currency);
  const money = (amount: number) => ({ amountMinor: amount * unit, currency });
  const condition = (key: ConditionKey, value: Readonly<Record<string, unknown>>) => ({
    key,
    value,
  });
  const benefit = (key: BenefitKey, value: Readonly<Record<string, unknown>>) => ({ key, value });

  const freeDelivery = (minimum: number, perMonth: number | null) =>
    benefit('delivery.free', { minimum: money(minimum), perMonth });
  const deliveryDiscount = (rateBps: number) =>
    benefit('delivery.discount', { rateBps, when: 'below-free-delivery' });
  const memberDay = (rateBps: number) =>
    benefit('wallet.member-day', { rateBps, weekdays: ['WED'], perOrder: money(5) });

  const plan = (
    tone: 'bronze' | 'silver' | 'gold',
    names: Readonly<Record<string, string>>,
    level: Level | null,
    benefits: DraftContent['benefits'],
    offers: readonly PlanOffer[] = [],
  ): ClubPlan => ({
    key: tone,
    draft: {
      presentation: { names, descriptions: {}, tone, visibility: 'public' },
      audience: NO_CONDITIONS,
      entryConditions:
        level === null
          ? NO_CONDITIONS
          : {
              mode: 'any',
              items: [
                condition('orders.spend', { amount: money(level.spend), days: LEVEL_DAYS }),
                condition('orders.count', {
                  count: level.orders,
                  days: LEVEL_DAYS,
                  minOrder: money(MIN_ORDER),
                }),
              ],
            },
      // Empty: a level is kept by the conditions that reach it.
      stayConditions: NO_CONDITIONS,
      benefits,
      lifeCycle: {
        lengthDays: level === null ? null : LEVEL_DAYS,
        graceDays: 0,
        reminderDays: level === null ? [] : [14],
      },
      offers,
    },
  });

  return [
    plan('bronze', { en: 'Bronze', fa: 'برنزی', ar: 'برونزي' }, null, [freeDelivery(99, null)]),
    plan('silver', { en: 'Silver', fa: 'نقره‌ای', ar: 'فضي' }, { spend: 250, orders: 5 }, [
      freeDelivery(89, null),
      deliveryDiscount(2_000),
      memberDay(300),
    ]),
    plan(
      'gold',
      { en: 'Gold', fa: 'طلایی', ar: 'ذهبي' },
      { spend: 500, orders: 10 },
      [freeDelivery(79, 8), deliveryDiscount(4_000), memberDay(500)],
      [{ kind: 'pass', price: money(99), months: 12, trialDays: 0, capacity: null }],
    ),
  ];
}
