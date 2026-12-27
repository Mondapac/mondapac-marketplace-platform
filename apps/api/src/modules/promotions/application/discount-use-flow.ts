// Reporting's reads for Analytics > Marketing (marketing plan PR 0.8): the discounts paid orders
// took, the discounts running now and the two counts of the admin work queue.
import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { isPlatformAdminActor, type AccessDenied } from '../../../platform/authz';
import { countAdminWorkQueue } from '../../../platform/work-queue/count-work-queue';
import type {
  WorkQueueCount,
  WorkQueueCountQuery,
} from '../../../platform/work-queue/work-queue-count';
import {
  MAX_CREDIT_REPORT_IDS,
  MAX_DISCOUNTED_ORDERS_PAGE,
  MAX_RANKED_DISCOUNTS,
  MAX_RUNNING_DISCOUNTS,
  RUNNING_FIRST_ORDER,
  RUNNING_FREE_DELIVERY,
  type CreditReportFailure,
  type CreditReportWindow,
  type DiscountCostFailure,
  type DiscountedOrdersPage,
  type OrderDiscountUse,
  type RunningBudget,
  type RunningDiscount,
  type RunningDiscounts,
} from '../contracts/promotions-reporting.facade';
import { budgetUseOf, displayStatusOf } from '../domain/display-status';
import { type DiscountType, taxAllows } from '../domain/promotion';
import { budgetMonthOf } from '../domain/redemption';
import { effectiveFirstOrder } from './admin-settings-flow';
import { activeSettings } from './market-switch';
import type { DiscountUseReader, LiveDiscount } from './ports/discount-use.reader';
import type { PromotionsSettings } from './ports/promotions-policy';
import type { SellerNames } from './ports/seller-names';
import type { PromotionsDependencies } from './promotions-dependencies';
import { budgetWarningIds } from './promotion-list-flow';

const logger = new Logger('DiscountUses');

export interface DiscountUseDependencies extends PromotionsDependencies {
  readonly discountUses: DiscountUseReader;
  readonly sellerNames: SellerNames;
}

export interface DiscountedOrdersInput {
  readonly window: CreditReportWindow;
  readonly after: string | null;
  readonly limit: number;
}

export interface DiscountUsesOfOrdersInput {
  readonly orderIds: readonly Id<'Order'>[];
}

export interface RunningDiscountsInput {
  readonly rankedKeys: readonly string[];
  readonly limit: number;
}

const invalid = err({ code: 'validation.failed' } as const);

const isInstant = (value: unknown): value is Temporal.Instant =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { epochNanoseconds?: unknown }).epochNanoseconds === 'bigint';

const orderIdOf = (value: unknown): Id<'Order'> | null => {
  const parsed = typeof value === 'string' ? parseId<'Order'>(value) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
};

const inRange = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max;

/** One page of the discounted orders of a window: a forward one, a well-formed cursor, 1 to 100. */
export async function discountedOrders(
  deps: DiscountUseDependencies,
  context: CallContext,
  input: DiscountedOrdersInput,
): Promise<Result<DiscountedOrdersPage, CreditReportFailure>> {
  const window = input?.window;
  if (window === undefined || window === null || !isInstant(window.to)) return invalid;
  if (window.from !== null) {
    if (!isInstant(window.from)) return invalid;
    if (window.from.epochNanoseconds >= window.to.epochNanoseconds) return invalid;
  }
  const limit = input.limit;
  if (!inRange(limit, MAX_DISCOUNTED_ORDERS_PAGE)) return invalid;
  const after = input.after === null ? null : orderIdOf(input.after);
  if (after === null && input.after !== null) return invalid;
  return deps.unitOfWork.run<DiscountedOrdersPage, CreditReportFailure>(
    context.market,
    async () =>
      ok(
        await deps.discountUses.discountedOrders(
          context.market,
          { from: window.from, to: window.to },
          after,
          limit,
        ),
      ),
    { readOnly: true },
  );
}

/** The discounts of the orders: 1 to 100 well-formed ids, else `validation.failed`. */
export async function discountUsesOfOrders(
  deps: DiscountUseDependencies,
  context: CallContext,
  input: DiscountUsesOfOrdersInput,
): Promise<Result<readonly OrderDiscountUse[], CreditReportFailure>> {
  const asked: unknown = input?.orderIds;
  if (!Array.isArray(asked) || !inRange(asked.length, MAX_CREDIT_REPORT_IDS)) return invalid;
  const ids = new Set<Id<'Order'>>();
  for (const value of asked as unknown[]) {
    const id = orderIdOf(value);
    if (id === null) return invalid;
    ids.add(id);
  }
  return deps.unitOfWork.run<readonly OrderDiscountUse[], CreditReportFailure>(
    context.market,
    async () => ok(await deps.discountUses.usesOf(context.market, [...ids])),
    { readOnly: true },
  );
}

function budgetOf(
  period: RunningBudget['period'],
  amount: bigint | null,
  spent: bigint,
): RunningBudget | null {
  const use = budgetUseOf(amount, spent);
  return use === null || amount === null ? null : { period, amount, spent, ...use };
}

/** The Market's own first-order discount as a running one; null while it is off. In a read unit. */
async function firstOrderRow(
  deps: DiscountUseDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  now: Temporal.Instant,
): Promise<RunningDiscount | null> {
  // As checkout does: the platform's own money needs the Market's tax ruling.
  if (!taxAllows(settings.rules, 'platform-discounts')) return null;
  const { settings: offer } = await effectiveFirstOrder(deps, context, settings);
  if (offer === null || !offer.enabled) return null;
  const month = budgetMonthOf(now, settings.timeZone);
  const spent = await deps.redemptions.firstOrderSpent(context.market, month);
  return {
    key: RUNNING_FIRST_ORDER,
    source: 'market-setting',
    type: 'FIRST_ORDER',
    name: null,
    seller: null,
    payer: 'PLATFORM',
    endsAt: null,
    budget: budgetOf('month', offer.monthlyBudgetMinor, spent),
  };
}

const FREE_DELIVERY: RunningDiscount = {
  key: RUNNING_FREE_DELIVERY,
  source: 'market-setting',
  type: 'FREE_SHIPPING',
  name: null,
  seller: null,
  payer: 'PLATFORM',
  endsAt: null,
  budget: null,
};

const promotionRow = (one: LiveDiscount): RunningDiscount => ({
  key: one.id,
  source: 'promotion',
  // The reader leaves the credit types out.
  type: one.type as DiscountType,
  name: one.name,
  seller: one.ownerSellerId === null ? null : { id: one.ownerSellerId, storeName: null },
  payer: one.funding,
  endsAt: one.endsAt,
  budget: budgetOf('total', one.budgetMinor, one.spentMinor),
});

const NONE_RUNNING: RunningDiscounts = {
  running: 0,
  firstOrderOn: false,
  freeDeliveryOn: false,
  items: [],
};

async function withStoreNames(
  deps: DiscountUseDependencies,
  context: CallContext,
  items: readonly RunningDiscount[],
): Promise<readonly RunningDiscount[]> {
  const ids = [...new Set(items.flatMap((item) => (item.seller === null ? [] : [item.seller.id])))];
  if (ids.length === 0) return items;
  const names = await deps.sellerNames.storeNames(context, ids);
  if (names === 'unavailable') return items;
  return items.map((item) =>
    item.seller === null
      ? item
      : { ...item, seller: { id: item.seller.id, storeName: names.get(item.seller.id) ?? null } },
  );
}

/** What runs now, the asked keys first. A platform admin; at most 50 rows and 5,000 keys. */
export async function runningDiscounts(
  deps: DiscountUseDependencies,
  context: CallContext,
  input: RunningDiscountsInput,
): Promise<Result<RunningDiscounts, DiscountCostFailure>> {
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  const asked: unknown = input?.rankedKeys;
  if (!Array.isArray(asked) || asked.length > MAX_RANKED_DISCOUNTS) return invalid;
  if (!inRange(input.limit, MAX_RUNNING_DISCOUNTS)) return invalid;
  const rank = new Map<unknown, number>(asked.map((key: unknown, index) => [key, index]));
  try {
    const switched = await activeSettings(deps, context);
    if (!switched.ok) {
      return switched.error.code === 'promotions.disabled'
        ? ok(NONE_RUNNING)
        : err({ code: 'promotions.unavailable' });
    }
    const settings = switched.value;
    const now = deps.clock.now();
    const unit = await deps.unitOfWork.run<readonly RunningDiscount[], never>(
      context.market,
      async () => {
        const live = await deps.discountUses.liveDiscounts(context.market, now);
        const firstOrder = await firstOrderRow(deps, context, settings, now);
        const freeDelivery = (await deps.freeShipping.find(context.market))?.enabled === true;
        return ok([
          ...live
            .filter((one) => displayStatusOf({ ...one, status: 'ACTIVE' }, now) === 'ACTIVE')
            .map(promotionRow),
          ...(firstOrder === null ? [] : [firstOrder]),
          ...(taxAllows(settings.rules, 'platform-free-delivery') && freeDelivery
            ? [FREE_DELIVERY]
            : []),
        ]);
      },
      { readOnly: true },
    );
    if (!unit.ok) return err({ code: 'promotions.unavailable' });
    const all = unit.value;
    const placeOf = (item: RunningDiscount) => rank.get(item.key) ?? MAX_RANKED_DISCOUNTS;
    // A stable sort: the ones without a rank keep the order they were read in.
    const first = [...all].sort((a, b) => placeOf(a) - placeOf(b)).slice(0, input.limit);
    return ok({
      running: all.length,
      firstOrderOn: all.some((item) => item.key === RUNNING_FIRST_ORDER),
      freeDeliveryOn: all.some((item) => item.key === RUNNING_FREE_DELIVERY),
      items: await withStoreNames(deps, context, first),
    });
  } catch (error) {
    logger.warn({
      msg: 'promotions.running-discounts.read-failed',
      thrown:
        error instanceof Error && /^[A-Za-z0-9_]{1,64}$/.test(error.constructor.name)
          ? error.constructor.name
          : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'promotions.unavailable' });
  }
}

const EMPTY_QUEUE: WorkQueueCount = { count: 0, overdue: 0, oldestAt: null };

/**
 * The Market's settings for a work-queue count: null while promotions are off, so the queue is
 * empty, as the pages it links to are.
 */
async function queueSettings(
  deps: DiscountUseDependencies,
  context: CallContext,
  query: WorkQueueCountQuery,
): Promise<Result<PromotionsSettings | null, AccessDenied>> {
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  if (query.signal.aborted) return err({ code: 'access.unavailable' });
  try {
    const switched = await activeSettings(deps, context);
    if (switched.ok) return switched;
    return switched.error.code === 'promotions.disabled'
      ? ok(null)
      : err({ code: 'access.unavailable' });
  } catch {
    return err({ code: 'access.unavailable' });
  }
}

/** The open entries of the review queue; one is overdue once it waited since `staleBefore`. */
export async function countReviewsToDecide(
  deps: DiscountUseDependencies,
  context: CallContext,
  query: WorkQueueCountQuery,
): Promise<Result<WorkQueueCount, AccessDenied>> {
  const settings = await queueSettings(deps, context, query);
  if (!settings.ok) return settings;
  if (settings.value === null) return ok(EMPTY_QUEUE);
  return countAdminWorkQueue(
    { unitOfWork: deps.unitOfWork, counts: deps.discountUses },
    context,
    query,
    (counts) => counts.openReviews(context.market, query.staleBefore),
  );
}

/** The buyer referrals held for a person; one is overdue once it waited since `staleBefore`. */
export async function countReferralsToReview(
  deps: DiscountUseDependencies,
  context: CallContext,
  query: WorkQueueCountQuery,
): Promise<Result<WorkQueueCount, AccessDenied>> {
  const settings = await queueSettings(deps, context, query);
  if (!settings.ok) return settings;
  if (settings.value === null) return ok(EMPTY_QUEUE);
  return countAdminWorkQueue(
    { unitOfWork: deps.unitOfWork, counts: deps.discountUses },
    context,
    query,
    (counts) => counts.heldReferrals(context.market, query.staleBefore),
  );
}

/** The budgets at the warning level or spent: the running promotions' and the first order's. */
export async function countBudgetsNearLimit(
  deps: DiscountUseDependencies,
  context: CallContext,
  query: WorkQueueCountQuery,
): Promise<Result<WorkQueueCount, AccessDenied>> {
  const found = await queueSettings(deps, context, query);
  if (!found.ok) return found;
  const settings = found.value;
  if (settings === null) return ok(EMPTY_QUEUE);
  return countAdminWorkQueue(
    { unitOfWork: deps.unitOfWork, counts: deps.discountUses },
    context,
    query,
    async () => {
      const promotions = await budgetWarningIds(deps, context, query.now);
      const firstOrder = await firstOrderRow(deps, context, settings, query.now);
      const level = firstOrder?.budget?.level ?? 'ok';
      const count = promotions.length + (level === 'ok' ? 0 : 1);
      return { count, overdue: 0, oldestAt: null };
    },
  );
}
