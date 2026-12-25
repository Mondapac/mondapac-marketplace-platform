import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { PublicOffer } from '../contracts/promotions.facade';
import { budgetMonthOf } from '../domain/redemption';
import { effectiveFirstOrder } from './admin-settings-flow';
import { checkoutCustomerOf } from './caller';
import { listMyCoupons, type MyCoupon } from './coupon-flow';
import type { PromotionsFailure } from './failures';
import { activeSettings } from './market-switch';
import { firstOrderOffer } from './offer-flow';
import type { PromotionsSettings } from './ports/promotions-policy';
import type { PublicStore, PublicStores } from './ports/public-stores';
import type { PromotionsDependencies } from './promotions-dependencies';

// What the buyer's Rewards page is told about discounts (marketing phase 1, PR 1.5): the customer's
// coupons with the shop each is for, whether a code can be added now, and the first-order discount
// while it is really there for this customer.

export interface MyRewardsDependencies extends PromotionsDependencies {
  readonly publicStores: PublicStores;
}

/** A coupon of the list, with the one shop it is good at; null for all, for several, or not known. */
export interface MyCouponWithStore extends MyCoupon {
  readonly store: PublicStore | null;
}

/** The first-order discount as its customer is told about it. It needs no code. */
export type MyFirstOrder = Pick<PublicOffer, 'reward' | 'cap' | 'minSpend'> & {
  readonly currency: string;
};

export interface MyRewards {
  readonly coupons: readonly MyCouponWithStore[];
  /** Promotions are on: a code can be added. */
  readonly canAddCode: boolean;
  readonly firstOrder: MyFirstOrder | null;
}

export async function viewMyRewards(
  deps: MyRewardsDependencies,
  context: CallContext,
): Promise<Result<MyRewards, PromotionsFailure>> {
  const accountId = checkoutCustomerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) {
    return switched.error.code === 'promotions.disabled'
      ? ok({ coupons: [], canAddCode: false, firstOrder: null })
      : switched;
  }
  const listed = await listMyCoupons(deps, context);
  if (!listed.ok) return listed;
  const { coupons } = listed.value;
  const [stores, firstOrder] = await Promise.all([
    deps.publicStores.storesOf(context, [
      ...new Set(coupons.flatMap(({ sellerId }) => (sellerId === null ? [] : [sellerId]))),
    ]),
    firstOrderFor(deps, context, switched.value, accountId, () =>
      deps.customerAccounts.isNewPerson(context),
    ),
  ]);
  return ok({
    coupons: coupons.map((coupon) => ({
      ...coupon,
      store: coupon.sellerId === null ? null : (stores.get(coupon.sellerId) ?? null),
    })),
    canAddCode: true,
    firstOrder,
  });
}

/**
 * The Market's first-order discount, only while an order of this customer would get it: switched on,
 * its money allowed, enough of the month's budget left, no earlier order of theirs holding it (an
 * unpaid one does), and the customer known to have never ordered.
 * Anything that cannot be read is null: the page then promises nothing.
 */
export async function firstOrderFor(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  accountId: Id<'Account'>,
  isNewPerson: () => Promise<boolean>,
): Promise<MyFirstOrder | null> {
  try {
    const read = await deps.unitOfWork.run<PublicOffer | null, never>(
      context.market,
      async () => {
        const first = (await effectiveFirstOrder(deps, context, settings)).settings;
        if (first === null) return ok(null);
        const offer = firstOrderOffer(first, settings);
        if (!offer.live) return ok(null);
        const month = budgetMonthOf(deps.clock.now(), settings.timeZone);
        const spent = await deps.redemptions.firstOrderSpent(context.market, month);
        // What is left must pay all that the page promises: an order takes no more than the rest.
        const promised =
          offer.reward.kind === 'fixed' ? offer.reward.amount.amount : (offer.cap?.amount ?? 1n);
        if (first.monthlyBudgetMinor - spent < promised) return ok(null);
        const taken = await deps.redemptions.customerFirstOrders(context.market, accountId);
        return ok(taken === 0 ? offer : null);
      },
      { readOnly: true },
    );
    if (!read.ok || read.value === null) return null;
    const last = await deps.orderHistory.lastOrderAt(context, accountId);
    if (!last.known || last.value !== null) return null;
    if (!(await isNewPerson())) return null;
    const { reward, cap, minSpend } = read.value;
    return { reward, cap, minSpend, currency: settings.currency };
  } catch {
    return null;
  }
}
