import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { CarrierBooking } from '../domain/carrier-booking';
import {
  chargesOverCap,
  totalUpTo,
  type BookedCharge,
  type CarrierCharge,
  type ReportedCharge,
} from '../domain/carrier-charge';
import type { DriveCharged } from '../domain/drive-webhook-event';
import { DeliveryChargedOverCap } from '../domain/events';
import type { FleetCode } from '../domain/fleet';
import { limitsOrUnreadable, UNREADABLE } from './fleet-router';
import type { CarrierGateway } from './ports/carrier-gateway';
import type { DeliveryLimitsInForce } from './ports/delivery-limits';
import type { ShippingDependencies } from './shipping-dependencies';

// What a fleet says it charged for a delivery, line by line. The fleet calculates every cost; the
// platform stores its lines once, adds them up and tells an admin when they pass the quote the buyer
// was charged for by more than the Market's cap. A webhook brings each line, and the catch-up job
// reads the fleet's own list for the ones that never arrived. Logs hold ids, codes and amounts.

const logger = new Logger('ShippingCarrierCharges');

/** Stored with the charges of the booking after it, in the fleet's order. */
interface StoredCharge {
  readonly recorded: boolean;
  readonly charges: readonly BookedCharge[];
}

/**
 * Stores one line of a booking, in the caller's unit. The first time the booking's charges pass the
 * quote by more than the cap the booking is marked and the event is appended, unless a fallback to
 * this fleet told the admin already. A booking without a quote has nothing to compare with.
 */
export async function storeCharge(
  deps: ShippingDependencies,
  context: CallContext,
  booking: CarrierBooking,
  charge: CarrierCharge,
  limits: DeliveryLimitsInForce,
  now: Temporal.Instant,
): Promise<StoredCharge> {
  const { market } = context;
  const { orderId, sellerOrderId, sellerId, chargedQuote } = booking;
  const id = deps.ids.next<'CarrierCharge'>();
  const recorded = await deps.ledger.recordCharge(market, booking, charge, { id, at: now });
  const all = (await deps.ledger.chargesOf(market, [sellerOrderId])).get(sellerOrderId) ?? [];
  const charges = all.filter(({ bookingId }) => bookingId === booking.id);
  if (recorded === 'duplicate') return { recorded: false, charges };
  if (
    chargesOverCap(charges, chargedQuote, limits.fallbackCapMinor) &&
    (await deps.ledger.markChargesOverCap(market, booking.id, now))
  ) {
    const fallback = await deps.ledger.findFallback(market, sellerOrderId);
    if (fallback === null || !fallback.overCap || fallback.bookedFleet !== booking.fleet) {
      await deps.outbox.append(context, [
        DeliveryChargedOverCap.record({
          aggregateId: id,
          aggregateVersion: 1,
          occurredAt: now,
          payload: { orderId, sellerOrderId, sellerId },
        }),
      ]);
    }
  }
  return { recorded: true, charges };
}

/** The fleet's total and ours are compared and only logged: ours is the sum of the stored lines. */
export function warnOfTotal(
  context: CallContext,
  { deliveryId, charge }: Pick<DriveCharged, 'deliveryId' | 'charge'>,
  told: NonNullable<DriveCharged['total']>,
  charges: readonly CarrierCharge[],
): void {
  const ours = totalUpTo(charges, charge.externalRef);
  if (ours?.minor === told.minor) return;
  logger.warn({
    msg: 'shipping.carrier-charges-differ',
    fleet: 'mondapac_drive',
    carrierReference: deliveryId,
    line: charge.externalRef,
    ours: ours?.minor.toString() ?? null,
    ourLines: ours?.lines ?? 0,
    theirs: told.minor.toString(),
    theirLines: told.lines,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/** Read again before where the last run stopped: a line may become visible after a later one. */
export const CHARGES_OVERLAP = Temporal.Duration.from({ minutes: 10 });
/** Pages read per fleet and run; the next run goes on where this one stopped. */
export const MAX_CHARGE_PAGES = 20;
/**
 * The daily recheck reads this far back again, for the lines that were left out: of a booking stored
 * hours after its charge (an unanswered call an admin settled later), or of a kind a later release
 * knows.
 */
export const RECHECK_BACK = Temporal.Duration.from({ hours: 7 * 24 });
export const MAX_RECHECK_PAGES = 200;

export interface CollectSummary {
  readonly fleets: number;
  readonly read: number;
  readonly recorded: number;
  /** Lines left out: unreadable, in another currency, or of a delivery the platform does not know. */
  readonly skipped: number;
}

export type CollectFailure = { readonly code: 'shipping.carrier-unavailable' };

const UNAVAILABLE = { code: 'shipping.carrier-unavailable' } as const;

/**
 * `collect-carrier-charges`: reads, for each fleet that tells its charges and has keys in the Market
 * (also while it is switched off for new orders), its list from ten minutes before where the last run
 * stopped, and stores the lines the webhooks did not bring. Each line has a unit of its own, and the
 * place is noted only after a whole page is stored, so a failure loses nothing. Idempotent and safe
 * to overlap with itself and with a webhook. A `recheck` reads the last {@link RECHECK_BACK} again
 * and leaves the noted place alone.
 */
export async function collectCarrierCharges(
  deps: ShippingDependencies,
  context: CallContext,
  { recheck }: { readonly recheck: boolean },
): Promise<Result<CollectSummary, CollectFailure>> {
  const { market } = context;
  const gateways = deps.fleets
    .all()
    .filter((gateway) => gateway.charges !== undefined && gateway.reachable(market));
  const summary = { fleets: gateways.length, read: 0, recorded: 0, skipped: 0 };
  if (gateways.length === 0) return ok(summary);
  const limits = await limitsOrUnreadable(deps, context);
  if (limits === UNREADABLE) return err(UNAVAILABLE);
  let failed = false;
  for (const gateway of gateways) {
    if (!(await collectFrom(deps, context, gateway, limits, recheck, summary))) failed = true;
  }
  logger.log({
    msg: 'shipping.carrier-charges-collected',
    ...summary,
    recheck,
    failed,
    marketId: market.marketId,
    correlationId: context.correlationId,
  });
  return failed ? err(UNAVAILABLE) : ok(summary);
}

/** One fleet's list; false when it, or a store, did not answer. */
async function collectFrom(
  deps: ShippingDependencies,
  context: CallContext,
  gateway: CarrierGateway,
  limits: DeliveryLimitsInForce,
  recheck: boolean,
  summary: { read: number; recorded: number; skipped: number },
): Promise<boolean> {
  const { market } = context;
  const { fleet } = gateway;
  const warn = (msg: string, fields: Record<string, unknown>): void =>
    logger.warn({
      msg,
      fleet,
      ...fields,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
  let recordedFrom: Temporal.Instant | null = deps.clock.now().subtract(RECHECK_BACK);
  if (!recheck) {
    const since = await deps.unitOfWork.run(
      market,
      async () => ok(await deps.ledger.chargesReadUntil(market, fleet)),
      { readOnly: true },
    );
    if (!since.ok) return false;
    recordedFrom = since.value?.subtract(CHARGES_OVERLAP) ?? null;
  }
  const maxPages = recheck ? MAX_RECHECK_PAGES : MAX_CHARGE_PAGES;
  let after: string | null = null;
  for (let page = 0; page < maxPages; page += 1) {
    const answer = await gateway.charges!(market, { recordedFrom, after });
    if (!answer.ok) {
      warn('shipping.carrier-charges-unread', { code: answer.error.code });
      return false;
    }
    const { lines, unreadable, next } = answer.value;
    summary.read += lines.length + unreadable;
    summary.skipped += unreadable;
    if (unreadable > 0) warn('shipping.carrier-charges-unreadable', { lines: unreadable });
    if (
      lines.length > 0 &&
      !(await storePage(deps, context, fleet, lines, limits, summary, warn))
    ) {
      return false;
    }
    if (lines.length > 0 && !recheck && !(await notePlace(deps, context, fleet, lines))) {
      return false;
    }
    if (next === null) return true;
    after = next;
  }
  warn('shipping.carrier-charges-more', { pages: maxPages });
  return true;
}

async function storePage(
  deps: ShippingDependencies,
  context: CallContext,
  fleet: FleetCode,
  lines: readonly ReportedCharge[],
  limits: DeliveryLimitsInForce,
  summary: { recorded: number; skipped: number },
  warn: (msg: string, fields: Record<string, unknown>) => void,
): Promise<boolean> {
  const { market } = context;
  const refs = lines.map(({ externalRef }) => externalRef);
  const held = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.ledger.heldCharges(market, fleet, refs)),
    { readOnly: true },
  );
  if (!held.ok) return false;
  const currency = deps.policy.currency(market);
  for (const line of lines) {
    if (held.value.has(line.externalRef)) continue;
    const about = { line: line.externalRef, carrierReference: line.deliveryId };
    if (line.amount.currency !== currency) {
      summary.skipped += 1;
      warn('shipping.carrier-charge-currency', about);
      continue;
    }
    const stored = await deps.unitOfWork.run<'recorded' | 'held' | 'unknown', CollectFailure>(
      market,
      async () => {
        const booking = await deps.bookings.findChargeable(market, fleet, line.deliveryId);
        if (booking === null || booking.sellerOrderId !== line.externalReference) {
          return ok('unknown');
        }
        const now = deps.clock.now();
        const { recorded } = await storeCharge(deps, context, booking, line, limits, now);
        return ok(recorded ? 'recorded' : 'held');
      },
    );
    if (!stored.ok) return false;
    if (stored.value === 'recorded') summary.recorded += 1;
    if (stored.value === 'unknown') {
      summary.skipped += 1;
      warn('shipping.carrier-charge-unknown-delivery', about);
    }
  }
  return true;
}

/** Notes that the list was read up to the newest of these lines. */
async function notePlace(
  deps: ShippingDependencies,
  { market }: CallContext,
  fleet: FleetCode,
  lines: readonly ReportedCharge[],
): Promise<boolean> {
  const now = deps.clock.now();
  const latest = lines
    .map(({ recordedAt }) => recordedAt)
    .reduce((a, b) => (Temporal.Instant.compare(a, b) >= 0 ? a : b));
  // Never past now: a fleet's wrong clock must not make later runs skip lines.
  const until = Temporal.Instant.compare(latest, now) > 0 ? now : latest;
  const moved = await deps.unitOfWork.run(market, async () => {
    await deps.ledger.moveChargesReadUntil(market, fleet, until, now);
    return ok(undefined);
  });
  return moved.ok;
}
