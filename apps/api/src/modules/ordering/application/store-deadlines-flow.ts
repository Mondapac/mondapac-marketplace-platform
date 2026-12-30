import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  acceptanceClockOf,
  acceptByOn,
  acceptTargetOn,
  addBusinessMinutes,
  readyDeadlineOf,
  STORE_HOURS_WALK_DAYS,
  type AcceptanceRules,
  type OpenMinutesClock,
} from '../domain/acceptance';
import type { OrderState, PaidAcceptance, SellerOrder } from '../domain/order';
import { graceEndBy, readyDeadlineBy } from '../domain/store-hours';
import type { OrderingPolicy } from './ports/ordering-policy';
import type { SellerZones } from './ports/seller-zones';
import type { StoreHoursAnswer, StoreSchedules } from './ports/store-schedules';

// The deadlines of a paid order by the store's own hours (ADR-0064 decisions 6 and 7, seller panel
// upgrade PR 1.3), only behind the Market's switch. Each is worked out once, when its clock starts,
// and stored: accept by at payment, the ready deadline at the acceptance, the collect deadline at
// the ready mark. A read that fails never becomes a guess: the caller writes nothing.

const logger = new Logger('StoreDeadlines');

/**
 * What a payment confirmation does about the acceptance: how to start the seller orders at the
 * payment time, `no-deadline` when a store gives none (a real answer, not a failed read), or
 * `unreadable`.
 */
export type AcceptanceAtPayment =
  ((paidAt: Temporal.Instant) => PaidAcceptance) | 'no-deadline' | 'unreadable';

interface Deadline {
  readonly by: Temporal.Instant | null;
  readonly target: Temporal.Instant | null;
}

const later = (a: Temporal.Instant, b: Temporal.Instant) =>
  Temporal.Instant.compare(a, b) >= 0 ? a : b;

/**
 * {@link AcceptanceAtPayment} by the stores' own hours, all read before any stock or money moves.
 * `captured`: the money is already taken, so a store that gives no deadline gets the one of the
 * Market's week and the order goes on.
 */
export async function acceptanceByStoreHours(
  deps: {
    readonly storeSchedules: StoreSchedules;
    readonly sellerZones: SellerZones;
    readonly clock: { now(): Temporal.Instant };
  },
  context: CallContext,
  order: OrderState,
  rules: AcceptanceRules,
  captured: boolean,
): Promise<AcceptanceAtPayment> {
  // An Instant or Same day order waits clock minutes, so its store's hours are not needed.
  const needed = order.sellerOrders.filter(
    (seller) => !rules.enabled || acceptanceClockOf(seller.deliveryMethod) === 'business',
  );
  const sellerIds = [...new Set(needed.map((seller) => seller.sellerId))];
  let hours: ReadonlyMap<Id<'Seller'>, StoreHoursAnswer> | null;
  const zones = new Map<string, string>();
  try {
    hours =
      sellerIds.length === 0 ? new Map() : await deps.storeSchedules.hoursOf(context, sellerIds);
    if (hours === null) return 'unreadable';
    for (const sellerId of sellerIds) {
      const answer = hours.get(sellerId) ?? 'no-approved-seller';
      // A seller whose file is no longer approved: the order goes on with the Market's week.
      zones.set(
        sellerId,
        answer === 'no-approved-seller'
          ? await deps.sellerZones.zoneOf(context, sellerId)
          : answer.zone,
      );
    }
  } catch {
    return 'unreadable';
  }
  const answers = hours;
  const answerOf = (seller: SellerOrder) => answers.get(seller.sellerId) ?? 'no-approved-seller';

  if (!rules.enabled) {
    return (paidAt) => ({
      kind: 'accepted-at-payment',
      readyDeadline: new Map(
        order.sellerOrders.map((seller) => [
          seller.id,
          storedReadyDeadline(answerOf(seller), seller, paidAt, rules),
        ]),
      ),
    });
  }

  const marketWeek =
    (seller: SellerOrder): OpenMinutesClock =>
    (from, minutes) =>
      addBusinessMinutes(
        from,
        minutes,
        rules.businessHours,
        zones.get(seller.sellerId) ?? 'UTC',
        STORE_HOURS_WALK_DAYS,
      );
  const deadlineOn = (
    seller: SellerOrder,
    paidAt: Temporal.Instant,
    clock: OpenMinutesClock,
  ): Deadline => {
    const by = acceptByOn(rules, seller, paidAt, clock);
    return { by, target: acceptTargetOn(rules, seller, paidAt, clock, by) };
  };
  const deadlineAt = (seller: SellerOrder, paidAt: Temporal.Instant): Deadline => {
    const answer = answerOf(seller);
    return deadlineOn(
      seller,
      paidAt,
      answer === 'no-approved-seller'
        ? marketWeek(seller)
        : (from, minutes) => answer.addOpenMinutes(from, minutes),
    );
  };

  const checkedAt = deps.clock.now();
  const first = new Map<Id<'SellerOrder'>, Deadline>();
  for (const seller of order.sellerOrders) {
    let deadline = deadlineAt(seller, checkedAt);
    if (deadline.by === null) {
      logger.warn({
        msg: 'ordering.confirm-payment.no-acceptance-deadline',
        captured,
        sellerOrderId: seller.id,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      if (!captured) return 'no-deadline';
      deadline = deadlineOn(seller, checkedAt, marketWeek(seller));
    }
    first.set(seller.id, deadline);
  }
  return (paidAt) => {
    const deadlines = order.sellerOrders.map((seller) => {
      const now = deadlineAt(seller, paidAt);
      if (now.by !== null) return [seller.id, now] as const;
      // None any more at the later payment instant: the deadline of the check, never before payment.
      const { by, target } = first.get(seller.id)!;
      return [
        seller.id,
        {
          by: by === null ? null : later(by, paidAt),
          target: target === null ? null : later(target, paidAt),
        },
      ] as const;
    });
    return {
      kind: 'awaiting',
      acceptBy: new Map(deadlines.map(([id, { by }]) => [id, by])),
      acceptTarget: new Map(deadlines.map(([id, { target }]) => [id, target])),
    };
  };
}

/** The ready deadline to store; a seller without an approved file keeps the Market's grace. */
function storedReadyDeadline(
  answer: StoreHoursAnswer,
  sellerOrder: SellerOrder,
  acceptedAt: Temporal.Instant,
  rules: AcceptanceRules,
): Temporal.Instant {
  return answer === 'no-approved-seller'
    ? readyDeadlineOf({ ...sellerOrder, acceptedAt, readyDeadlineAt: null }, rules.readyGraceHours)!
    : readyDeadlineBy(answer, sellerOrder, acceptedAt, rules.readyGraceHours);
}

/**
 * What the seller's own step stores. While the store hours are off: no ready deadline (worked out at
 * each read), but the collect deadline, because the buyer's mail and order page promise it.
 */
export interface StepDeadlines {
  readyDeadline(sellerOrder: SellerOrder, acceptedAt: Temporal.Instant): Temporal.Instant | null;
  collectDeadline(readyAt: Temporal.Instant): Temporal.Instant | null;
}

/**
 * The deadlines of one seller's step (Accept, Ready), read before its unit. Null when the Market's
 * rules or the store's hours cannot be read: the step then writes nothing and the seller tries
 * again. The rules that cannot be read also hide the switch, so they are never taken for "off".
 */
export async function readStepDeadlines(
  deps: {
    readonly policy: Pick<OrderingPolicy, 'acceptanceRules'>;
    readonly storeSchedules: StoreSchedules;
  },
  context: CallContext,
  sellerId: Id<'Seller'>,
): Promise<StepDeadlines | null> {
  try {
    const rules = await deps.policy.acceptanceRules(context);
    if (rules === null) return null;
    if (!rules.storeHoursEnabled) {
      return {
        readyDeadline: () => null,
        collectDeadline: (readyAt) => readyAt.add({ hours: rules.readyGraceHours }),
      };
    }
    const hours = await deps.storeSchedules.hoursOf(context, [sellerId]);
    if (hours === null) return null;
    const answer = hours.get(sellerId) ?? 'no-approved-seller';
    return {
      readyDeadline: (sellerOrder, acceptedAt) =>
        storedReadyDeadline(answer, sellerOrder, acceptedAt, rules),
      collectDeadline: (readyAt) =>
        answer === 'no-approved-seller'
          ? readyAt.add({ hours: rules.readyGraceHours })
          : graceEndBy(answer, readyAt, rules.readyGraceHours),
    };
  } catch {
    return null;
  }
}
