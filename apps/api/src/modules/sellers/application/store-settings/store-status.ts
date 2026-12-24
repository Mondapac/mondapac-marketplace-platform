import { createHash } from 'node:crypto';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { HoursProblem, StoreHoursLimits } from '../../domain/store-hours';
import {
  closedBetween,
  openTimesPast,
  storeStateAt,
  type OpenSpan,
  type StoreSchedule,
} from '../../domain/store-schedule';
import {
  closingProblems,
  latestShortEnd,
  plannedClosing,
  type StoredClosedDays,
  type StoredShortStatus,
} from '../../domain/store-status';
import type { StoreState } from '../../domain/store-schedule';
import type { SellerActor } from '../draft/draft-support';
import type { MarketHours } from '../ports/market-hours';
import {
  NO_STORE_HOURS,
  type StoredStoreHours,
  type StoreHoursRepository,
} from '../ports/store-hours.repository';
import type { StoreOpenOrder, StoreOpenOrders } from '../ports/store-open-orders';
import {
  approvedZoneOf,
  localDateAt,
  scheduleOf,
  type StoreHoursFailure,
  type StoreHoursReadDependencies,
} from './store-hours';

// What the use cases of a store's status share (ADR-0064; seller panel upgrade PR 1.1).

export interface StoreStatusView {
  /** The Market's switch: off, the status has no effect on orders and no page shows it (R18). */
  readonly enabled: boolean;
  readonly zone: string;
  /** What buyers will see now, and until when that holds. */
  readonly state: StoreState;
  readonly shortStatus: StoredShortStatus | null;
  /** In force or planned. */
  readonly closedDays: StoredClosedDays | null;
  /** The instant "until we open again" stands for: the latest a busy time or a pause may last. */
  readonly latestShortEnd: Temporal.Instant;
  /** The open time ahead without the busy time or pause, to the first that ends after `latestShortEnd`. */
  readonly openTimes: readonly OpenSpan[];
  readonly limits: StoreHoursLimits;
}

/** The store as read at one instant: everything its status is judged by. */
export interface StoreNow {
  readonly now: Temporal.Instant;
  readonly today: Temporal.PlainDate;
  readonly stored: StoredStoreHours;
  readonly schedule: StoreSchedule;
  readonly enabled: boolean;
  readonly limits: StoreHoursLimits;
  readonly acceptanceMinutes: number;
}

/** The Market's part of {@link StoreNow}, read before the unit; null: cannot be read. */
export async function storeMarketRules(
  deps: Pick<StoreHoursReadDependencies, 'storeHoursLimits' | 'marketHours'>,
  context: CallContext,
): Promise<{ readonly limits: StoreHoursLimits; readonly market: MarketHours } | null> {
  const limits = deps.storeHoursLimits.limits(context.market);
  const market = await deps.marketHours.read(context);
  return limits === null || market === null ? null : { limits, market };
}

/** The store's part, inside the caller's unit and, for a change, after the store's row lock. */
export async function readStoreNow(
  deps: Pick<StoreHoursReadDependencies, 'storeHours' | 'revisions'>,
  context: CallContext,
  sellerId: Id<'Seller'>,
  now: Temporal.Instant,
  { limits, market }: { readonly limits: StoreHoursLimits; readonly market: MarketHours },
): Promise<StoreNow | null> {
  const zone = await approvedZoneOf(deps.revisions, context.market, sellerId);
  if (zone === null) return null;
  const today = localDateAt(now, zone);
  const found = await deps.storeHours.findMany(
    context.market,
    [sellerId],
    today.subtract({ days: 1 }),
  );
  const stored = found.get(sellerId) ?? NO_STORE_HOURS;
  return {
    now,
    today,
    stored,
    schedule: scheduleOf(stored, zone, market.week, now),
    enabled: market.enabled,
    limits,
    acceptanceMinutes: market.acceptanceMinutes,
  };
}

export const storeStatusView = ({ now, today, stored, schedule, enabled, limits }: StoreNow) => {
  const { closedDays } = stored;
  const latest = latestShortEnd(schedule, now, limits);
  return {
    enabled,
    zone: schedule.zone,
    state: storeStateAt(schedule, now),
    shortStatus: schedule.shortStatus === null ? null : stored.shortStatus,
    closedDays:
      closedDays === null || Temporal.PlainDate.compare(closedDays.lastDate, today) < 0
        ? null
        : closedDays,
    latestShortEnd: latest,
    openTimes: openTimesPast(schedule, now, latest),
    limits,
  } satisfies StoreStatusView;
};

/** Ends the open row of a group before another takes its place: now, or when it had passed. */
export async function supersede(
  storeHours: StoreHoursRepository,
  context: CallContext,
  owner: SellerActor,
  { now, schedule }: StoreNow,
  row: StoredShortStatus | StoredClosedDays | null,
): Promise<void> {
  if (row === null) return;
  const end = 'until' in row ? row.until : closedBetween(row, schedule.zone).end;
  const passed = Temporal.Instant.compare(end, now) <= 0;
  await storeHours.endStatus(context.market, owner.sellerId, row.id, {
    at: passed ? end : now,
    by: passed ? null : owner.accountId,
  });
}

export interface ClosingPlan {
  readonly closing: ReturnType<typeof plannedClosing> extends Result<infer T, unknown> ? T : never;
  readonly orders: readonly StoreOpenOrder[];
  /** There are more open orders than one read looks at. */
  readonly more: boolean;
  /** Names the closing and the list as they were shown; a save must send it back. */
  readonly confirmation: string;
}

/** Whether the store may close on these dates as it stands now. */
export function closingOf(
  store: StoreNow,
  wanted: { readonly firstDate: Temporal.PlainDate; readonly lastDate: Temporal.PlainDate },
): Result<ClosingPlan['closing'], readonly HoursProblem[]> {
  const planned = plannedClosing(wanted, store.schedule.closedDays, store.today, store.now);
  if (!planned.ok) return planned;
  const problems = closingProblems(
    { ...store.schedule, closedDays: { ...planned.value, message: null } },
    store.today,
    store.limits,
    store.acceptanceMinutes,
  );
  return problems.length > 0 ? err(problems) : planned;
}

/**
 * The open orders a closing touches, with the confirmation of that list. Read with no unit open.
 * The confirmation holds the dates, the closing it replaces and the references, so a new or a
 * finished order, or another member's closing, shows the list again. Not a secret.
 */
export async function closingPlan(
  openOrders: StoreOpenOrders,
  context: CallContext,
  store: StoreNow,
  closing: ClosingPlan['closing'],
): Promise<Result<ClosingPlan, StoreHoursFailure>> {
  const span = closedBetween({ ...closing, message: null }, store.schedule.zone);
  const from = Temporal.Instant.compare(span.start, store.now) < 0 ? store.now : span.start;
  const read = await openOrders.between(context, { from, to: span.end });
  if (read === null) return err({ code: 'sellers.unavailable' });
  const shown = [
    closing.firstDate.toString(),
    closing.lastDate.toString(),
    store.stored.closedDays?.id ?? null,
    read.orders.map(({ reference }) => reference),
    read.more,
  ];
  const confirmation = createHash('sha256')
    .update(JSON.stringify(shown))
    .digest('hex')
    .slice(0, 32);
  return ok({ closing, orders: read.orders, more: read.more, confirmation });
}
