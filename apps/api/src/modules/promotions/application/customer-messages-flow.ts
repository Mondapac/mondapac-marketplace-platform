import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { MAX_OWN, idOf, invalid, myCouponsOf, readCoupons } from './coupon-flow';
import type { PromotionsFailure } from './failures';
import { activeSettings } from './market-switch';
import { firstOrderFor, type MyFirstOrder } from './my-rewards-flow';
import type { PromotionsDependencies } from './promotions-dependencies';

// What the automatic emails of notifications (marketing plan PR 5.4) ask of promotions: whose
// coupons end soon, when a customer's first one does, and whether the first-order discount is there
// for a customer. Each answer follows what the customer's own Rewards page shows, so an email never
// promises what the page or the checkout would not give. System actor only; ids, counts and times.

/** The most customers one page reads, and the longest time a read looks at. */
export const MAX_ENDING_PAGE = 500;
export const MAX_ENDING_WINDOW_HOURS = 31 * 24;

export interface EndingWindow {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
}

const isWindow = ({ from, to }: EndingWindow): boolean => {
  const length = to.epochMilliseconds - from.epochMilliseconds;
  return length > 0 && length <= MAX_ENDING_WINDOW_HOURS * 3_600_000;
};

export interface CouponOwnersPage {
  readonly accountIds: readonly Id<'Account'>[];
  readonly nextAfter: Id<'Account'> | null;
}

/**
 * One page of the customers who may have a coupon or an added code that ends in the window, by
 * account id. Wider than {@link endingCouponsOf}, which says whether one is still ready to use.
 * Nobody while promotions are off.
 */
export async function couponOwnersOfEnding(
  deps: PromotionsDependencies,
  context: CallContext,
  input: EndingWindow & { readonly after: Id<'Account'> | null; readonly limit: number },
): Promise<Result<CouponOwnersPage, PromotionsFailure>> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  if (!isWindow(input)) return err(invalid('to', 'value'));
  const switched = await activeSettings(deps, context);
  if (!switched.ok) {
    return switched.error.code === 'promotions.disabled'
      ? ok({ accountIds: [], nextAfter: null })
      : switched;
  }
  const { market } = context;
  const { from, to, after } = input;
  const limit = Math.min(Math.max(Math.trunc(input.limit), 1), MAX_ENDING_PAGE);
  return deps.unitOfWork.run<CouponOwnersPage, PromotionsFailure>(
    market,
    async () => {
      const promotionIds = await deps.promotions.codesEndingBetween(market, from, to);
      const coupons = await deps.coupons.ownersOfEnding(
        market,
        { from, to, promotionIds },
        after,
        limit,
      );
      const codes = await deps.savedCodes.ownersOf(market, promotionIds, after, limit);
      const accountIds = [...new Set([...coupons, ...codes])].sort().slice(0, limit);
      return ok({
        accountIds,
        nextAfter: accountIds.length < limit ? null : (accountIds.at(-1) ?? null),
      });
    },
    { readOnly: true },
  );
}

export interface EndingCoupons {
  /** How many of the customer's coupons and added codes are ready to use and end in the window. */
  readonly count: number;
  /** When the first of them ends; null for none. */
  readonly firstEndsAt: Temporal.Instant | null;
}

const NONE: EndingCoupons = { count: 0, firstEndsAt: null };

/** What of one customer's Rewards page ends in the window and can be used now. */
export async function endingCouponsOf(
  deps: PromotionsDependencies,
  context: CallContext,
  input: EndingWindow & { readonly accountId: unknown },
): Promise<Result<EndingCoupons, PromotionsFailure>> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  const accountId = idOf<'Account'>(input.accountId);
  if (accountId === null) return err(invalid('accountId', 'value'));
  if (!isWindow(input)) return err(invalid('to', 'value'));
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched.error.code === 'promotions.disabled' ? ok(NONE) : switched;
  const now = deps.clock.now();
  return deps.unitOfWork.run<EndingCoupons, PromotionsFailure>(
    context.market,
    async () => {
      const views = await readCoupons(deps, context, accountId, MAX_OWN, null, now);
      const saved = await deps.savedCodes.listOf(context.market, accountId, MAX_OWN);
      const mine = await myCouponsOf(deps, context, switched.value, accountId, views, saved, now);
      const ends = mine
        .flatMap(({ state, endsAt }) => (state === 'ready' && endsAt !== null ? [endsAt] : []))
        .filter(
          (end) =>
            end.epochMilliseconds >= input.from.epochMilliseconds &&
            end.epochMilliseconds < input.to.epochMilliseconds,
        )
        .sort((a, b) => a.epochMilliseconds - b.epochMilliseconds);
      return ok({ count: ends.length, firstEndsAt: ends[0] ?? null });
    },
    { readOnly: true },
  );
}

/**
 * The first-order discount while an order of this customer would get it, by the rule of the Rewards
 * page; null when it would not, and when anything of it cannot be read.
 */
export async function firstOrderOfferOf(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly accountId: unknown },
): Promise<Result<MyFirstOrder | null, PromotionsFailure>> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  const accountId = idOf<'Account'>(input.accountId);
  if (accountId === null) return err(invalid('accountId', 'value'));
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched.error.code === 'promotions.disabled' ? ok(null) : switched;
  return ok(
    await firstOrderFor(deps, context, switched.value, accountId, () =>
      deps.customerAccounts.isNewAccount(context, accountId),
    ),
  );
}
