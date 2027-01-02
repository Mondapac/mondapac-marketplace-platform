import { Logger } from '@nestjs/common';
import { err, money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Money, Result } from '@mondapac/shared-kernel';
import { OutboxWriteRefusedError } from '../../../platform/events/outbox-writer';
import { CarrierWebhookSignatureFailed } from '../../../platform/security-events/security-event-catalogue';
import type {
  CarrierBookingOutcome,
  CarrierDeliveryFailure,
  CarrierShipment,
  ClearCarrierAttemptFailure,
} from '../contracts/shipping.facade';
import {
  advanceBooking,
  delayBooking,
  newBooking,
  openDelay,
  progressOfFleetStatus,
  safeTrackingUrl,
  type CarrierBooking,
} from '../domain/carrier-booking';
import { carrierModeOf, parseBookingService } from '../domain/booking-service';
import { parseCarrierStop } from '../domain/carrier-stop';
import { auditCode, CarrierAttemptCleared } from '../domain/audit';
import type { BookedCharge } from '../domain/carrier-charge';
import { parseDriveWebhook, toFleetStatus, type DriveCharged } from '../domain/drive-webhook-event';
import { MAX_PARCEL_GRAMS, MAX_PARCEL_LITRES } from '../domain/delivery-parcel';
import { delayView, type DeliveryDelayView } from '../domain/delivery-delay';
import { assessFallback } from '../domain/delivery-fallback';
import { CarrierDeliveryProgressed, DeliveryFallbackOverCap } from '../domain/events';
import { isFleetCode, TEMPERATURES, type FleetCode, type FleetNeed } from '../domain/fleet';
import {
  capableFleets,
  limitsOrUnreadable,
  quoteFleets,
  quoteRequestOf,
  routeBooking,
  serviceAreaOrUnreadable,
  UNREADABLE,
} from './fleet-router';
import { storeCharge, warnOfTotal } from './carrier-charge-flow';
import { deliveryZones } from './delivery-zones';
import type {
  CarrierBookingRequest,
  CarrierFailure,
  CarrierGateway,
} from './ports/carrier-gateway';
import type { OpenAttempt } from './ports/carrier-booking.repository';
import type { DeliveryFallbackRecord } from './ports/fleet-ledger.repository';
import type { ShippingDependencies } from './shipping-dependencies';

// The `real_time_delivery` FulfillmentStrategy (SHP-02/03): book a paid seller order with the
// fleet the router picks, take the carrier's signed status webhooks, cancel. The carrier is
// called outside every unit (P 3.1 row 5); each use case has at most one read-write unit.
// Personal data (the two stops) goes to the carrier only: it is never stored, logged or put in
// an event, and a log line carries ids and codes.

const logger = new Logger('ShippingCarrierFlow');

const idOf = <K extends string>(value: unknown): Id<K> | null => {
  const parsed = typeof value === 'string' ? parseId<K>(value) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
};

const UNAVAILABLE = { code: 'shipping.carrier-unavailable' } as const;

/** Nobody at the fleet has answered: where its courier is stays unknown. */
const notAnswered = (failure: CarrierFailure): boolean =>
  failure.code === 'carrier.unavailable' ||
  failure.code === 'carrier.not-sent' ||
  failure.code === 'carrier.unauthorized';

/** The event of a booking at its current version, for the unit that stores the change. */
export const progressed = (booking: CarrierBooking) =>
  CarrierDeliveryProgressed.record({
    aggregateId: booking.id,
    aggregateVersion: booking.version,
    occurredAt: booking.updatedAt,
    payload: {
      orderId: booking.orderId,
      sellerOrderId: booking.sellerOrderId,
      sellerId: booking.sellerId,
    },
  });

const log = (context: CallContext, msg: string, fields: Record<string, unknown>): void => {
  logger.log({
    msg,
    ...fields,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
};

/** The size of the parcel: what the request says, else the Market's defaults. */
function parcelOf(
  deps: ShippingDependencies,
  context: CallContext,
  raw: unknown,
):
  | {
      readonly ok: true;
      readonly parcel: CarrierBookingRequest['parcel'];
      readonly classes: string[];
      readonly heaviestItemGrams: number;
    }
  | { readonly ok: false; readonly fields: { path: string; code: string }[] } {
  const defaults = deps.carrierPolicy.parcelDefaults(context.market);
  const value = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const fields: { path: string; code: string }[] = [];
  const whole = (key: string, fallback: number, min: number, max: number): number => {
    const entry = value[key];
    if (entry === undefined || entry === null) return fallback;
    if (typeof entry !== 'number' || !Number.isInteger(entry) || entry < min || entry > max) {
      fields.push({ path: `parcel.${key}`, code: 'range' });
      return fallback;
    }
    return entry;
  };
  const weightGrams = whole('weightGrams', defaults.weightGrams, 1, MAX_PARCEL_GRAMS);
  // Without it the whole parcel counts as one item, as before the goods had weights.
  const heaviestItemGrams = whole('heaviestItemGrams', weightGrams, 1, MAX_PARCEL_GRAMS);
  const volumeLitres = whole('volumeLitres', defaults.volumeLitres, 1, MAX_PARCEL_LITRES);
  const itemCount = whole('itemCount', 1, 1, 10_000);
  const valueMinor = whole('declaredValueMinor', 0, 0, Number.MAX_SAFE_INTEGER);
  const temperature =
    value.temperature === undefined || value.temperature === null
      ? defaults.temperature
      : TEMPERATURES.find((candidate) => candidate === value.temperature);
  if (temperature === undefined) fields.push({ path: 'parcel.temperature', code: 'value' });
  const classes = Array.isArray(value.classes) ? (value.classes as unknown[]) : [];
  if (!classes.every((name) => typeof name === 'string' && /^[a-z][a-z0-9-]{0,39}$/u.test(name))) {
    fields.push({ path: 'parcel.classes', code: 'format' });
  }
  if (fields.length > 0 || temperature === undefined) return { ok: false, fields };
  return {
    ok: true,
    classes: classes as string[],
    heaviestItemGrams,
    parcel: {
      weightGrams,
      volumeLitres,
      temperature,
      itemCount,
      declaredValue: { amount: BigInt(valueMinor), currency: deps.policy.currency(context.market) },
    },
  };
}

/** The fleet and the fleet price the buyer was charged for, as ordering froze them on the seller order. */
function chargedOf(
  deps: ShippingDependencies,
  context: CallContext,
  raw: unknown,
):
  | {
      readonly ok: true;
      readonly charged: { readonly fleet: FleetCode; readonly quote: Money } | null;
    }
  | { readonly ok: false; readonly fields: { path: string; code: string }[] } {
  if (raw === undefined || raw === null) return { ok: true, charged: null };
  const value = (typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const minor = value.quoteMinor;
  const fields = [
    ...(isFleetCode(value.fleet) ? [] : [{ path: 'charged.fleet', code: 'value' }]),
    ...(Number.isSafeInteger(minor) && (minor as number) >= 0
      ? []
      : [{ path: 'charged.quoteMinor', code: 'range' }]),
  ];
  if (fields.length > 0 || !isFleetCode(value.fleet)) return { ok: false, fields };
  return {
    ok: true,
    charged: {
      fleet: value.fleet,
      quote: money(BigInt(minor as number), deps.policy.currency(context.market)),
    },
  };
}

/**
 * What a booking that replaced the charged fleet costs: the price the fleet's booking answer gave,
 * else the fleet's quote of the same trip. Null when neither can be read (an admin looks).
 */
async function bookedPriceOf(
  deps: ShippingDependencies,
  context: CallContext,
  gateway: CarrierGateway | undefined,
  answerPrice: Money | null | undefined,
  request: CarrierBookingRequest,
): Promise<Money | null> {
  if (answerPrice !== undefined && answerPrice !== null) return answerPrice;
  const capabilities = gateway?.capabilities(context.market) ?? null;
  if (gateway === undefined || capabilities === null) return null;
  // The booking already happened: the lookup is bounded, so it cannot eat the handler's budget.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), FALLBACK_PRICE_LOOKUP_MS);
  });
  try {
    const lookup = quoteFleets(
      deps,
      context,
      [{ gateway, capabilities }],
      quoteRequestOf(request),
    ).then((quotes) => quotes.get(gateway.fleet)?.price ?? null);
    return await Promise.race([lookup, limit]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The longest the price of a fallback fleet is looked up for after it booked the order. */
const FALLBACK_PRICE_LOOKUP_MS = 3_000;

/**
 * `book-carrier-delivery`: the router first (the fleets that are on for the Market and can carry
 * the order, ranked by the admin's active model for the buyer's method), then one booking per
 * seller order, naming the fleet that took it. An existing booking answers `already-booked`
 * without a call. A fleet that books once per `externalReference` (the seller order id) makes a
 * retry after a lost answer harmless; one that cannot is never repeated and never replaced, and
 * answers `unknown` (the order may be booked: an admin checks). A refusal by every capable fleet
 * answers `refused`; nobody able answers `no-carrier`. The seller never delivers instead:
 * ordering records that the platform must look at the order.
 */
export async function bookCarrierDelivery(
  deps: ShippingDependencies,
  context: CallContext,
  input: {
    readonly orderId: unknown;
    readonly sellerOrderId: unknown;
    readonly sellerId: unknown;
    readonly dropoff: unknown;
    readonly service: unknown;
    readonly parcel?: unknown;
    readonly charged?: unknown;
    readonly rebook?: unknown;
    readonly ready?: unknown;
    readonly buyerPaidMinor?: unknown;
    readonly displayReference?: unknown;
  },
): Promise<Result<CarrierBookingOutcome, CarrierDeliveryFailure>> {
  const rebook = input?.rebook === true;
  const orderId = idOf<'Order'>(input?.orderId);
  const sellerOrderId = idOf<'SellerOrder'>(input?.sellerOrderId);
  const sellerId = idOf<'Seller'>(input?.sellerId);
  const dropoff = parseCarrierStop(input?.dropoff, 'dropoff');
  const service = parseBookingService(input?.service);
  const parcel = parcelOf(deps, context, input?.parcel);
  const charged = chargedOf(deps, context, input?.charged);
  const paid = input?.buyerPaidMinor ?? null;
  const paidOk = paid === null || (Number.isSafeInteger(paid) && (paid as number) >= 0);
  const language = (input?.dropoff as { readonly language?: unknown } | null | undefined)?.language;
  const fields = [
    ...(orderId === null ? [{ path: 'orderId', code: 'format' }] : []),
    ...(sellerOrderId === null ? [{ path: 'sellerOrderId', code: 'format' }] : []),
    ...(sellerId === null ? [{ path: 'sellerId', code: 'format' }] : []),
    ...(dropoff.ok ? [] : dropoff.fields),
    ...(service.ok ? [] : service.fields),
    ...(parcel.ok ? [] : parcel.fields),
    ...(charged.ok ? [] : charged.fields),
    ...(paidOk ? [] : [{ path: 'buyerPaidMinor', code: 'range' }]),
  ];
  if (
    orderId === null ||
    sellerOrderId === null ||
    sellerId === null ||
    !dropoff.ok ||
    !service.ok ||
    !parcel.ok ||
    !charged.ok ||
    !paidOk
  ) {
    return err({ code: 'validation.failed', fields });
  }
  const { market } = context;
  const existing = await deps.unitOfWork.run(
    market,
    async () =>
      ok({
        booking: await deps.bookings.findBySellerOrder(market, sellerOrderId),
        attempt: await deps.bookings.findAttempt(market, sellerOrderId),
      }),
    { readOnly: true },
  );
  if (!existing.ok) return err(UNAVAILABLE);
  const { booking: old, attempt } = existing.value;
  if (old !== null && !rebook) return ok('already-booked');
  // A rebook replaces a delivery that failed or was cancelled; one still moving is never replaced.
  if (rebook && old !== null && old.progress !== 'exception' && old.progress !== 'cancelled') {
    return err({ code: 'shipping.rebook-not-allowed' });
  }

  /**
   * No fleet is asked. While an earlier try is open a fleet may still hold the delivery (it can have
   * been switched off since), so that is never told as "no carrier".
   */
  const nobody = (reason?: 'no-pickup' | 'pickup-invalid') => {
    const outcome = attempt === null ? ('no-carrier' as const) : ('unknown' as const);
    log(context, 'shipping.carrier-booking', {
      outcome,
      sellerOrderId,
      ...(attempt === null ? {} : { fleet: attempt }),
      ...(reason === undefined ? {} : { reason }),
    });
    return ok(outcome);
  };
  // A server that has just started may see every courier as off: asked again, never "no carrier".
  if (!deps.carrierPolicy.couriersKnown(market)) {
    log(context, 'shipping.carrier-booking', { outcome: 'couriers-not-read', sellerOrderId });
    return err(UNAVAILABLE);
  }
  if (!deps.fleets.all().some((gateway) => gateway.capabilities(market) !== null)) return nobody();
  const dropoffArea = await serviceAreaOrUnreadable(deps, context, dropoff.stop.postcode);
  if (dropoffArea === UNREADABLE) return err(UNAVAILABLE);

  const pickup = await deps.pickups.pickupOf(context, { sellerId, sellerOrderId, rebook });
  if (!pickup.ok) {
    if (pickup.error.code === 'pickup.unavailable') return err(UNAVAILABLE);
    return nobody('no-pickup');
  }
  const pickupStop = parseCarrierStop(pickup.value, 'pickup');
  if (!pickupStop.ok) {
    // The seller's file holds a phone or an address the carrier would refuse.
    return nobody('pickup-invalid');
  }
  const pickupArea = await serviceAreaOrUnreadable(deps, context, pickupStop.stop.postcode);
  if (pickupArea === UNREADABLE) return err(UNAVAILABLE);
  const need: FleetNeed = {
    method: service.service.method,
    hasWindow: service.service.window !== null,
    temperature: parcel.parcel.temperature,
    heaviestItemGrams: parcel.heaviestItemGrams,
    itemCount: parcel.parcel.itemCount,
    declaredValue: parcel.parcel.declaredValue,
    classes: parcel.classes,
    pickupArea,
    dropoffArea,
  };
  // Read before a courier is booked: a booking is never lost to a limit that cannot be read.
  const limits = await limitsOrUnreadable(deps, context);
  if (limits === UNREADABLE) return err(UNAVAILABLE);
  const capable = await capableFleets(deps, context, need, limits);
  if (capable === UNREADABLE) return err(UNAVAILABLE);
  if (capable.length === 0) return nobody();

  // The old booking is closed first: a failed delivery is dropped at its fleet (a fleet that says
  // it is final already is left), so two couriers never hold one parcel.
  if (rebook && old !== null && old.progress === 'exception') {
    const earlier = deps.fleets.get(old.fleet);
    const dropped =
      earlier === undefined ? null : await earlier.cancel(market, old.carrierReference);
    if (dropped !== null && !dropped.ok && notAnswered(dropped.error)) return err(UNAVAILABLE);
    // Not dropped: its courier may be on the way to the door again. Then a second courier is wrong.
    if (earlier !== undefined && dropped !== null && !dropped.ok) {
      const now = await earlier.status(market, old.carrierReference);
      if (!now.ok && notAnswered(now.error)) return err(UNAVAILABLE);
      if (now.ok && !['failed', 'returned', 'cancelled'].includes(now.value.status)) {
        return err({ code: 'shipping.rebook-not-allowed' });
      }
    }
  }
  let exclude: readonly FleetCode[] = [];
  if (rebook) {
    const held = await deps.unitOfWork.run(
      market,
      async () => ok(await deps.bookings.fleetsHeld(market, sellerOrderId)),
      { readOnly: true },
    );
    if (!held.ok) return err(UNAVAILABLE);
    exclude = held.value;
  }

  const routedRequest: CarrierBookingRequest = {
    externalReference: sellerOrderId,
    pickup: pickupStop.stop,
    dropoff: dropoff.stop,
    parcel: parcel.parcel,
    method: service.service.method,
    mode: carrierModeOf(service.service),
    window: service.service.window,
    ready: input.ready === true,
    dropoffLanguage: typeof language === 'string' ? language : null,
    buyerPaid: paid === null ? null : money(BigInt(paid as number), deps.policy.currency(market)),
    displayReference: typeof input.displayReference === 'string' ? input.displayReference : null,
  };
  const routed = await routeBooking(deps, context, {
    sellerOrderId,
    method: service.service.method,
    need,
    charged: charged.charged?.fleet ?? null,
    exclude,
    limits,
    request: routedRequest,
  });
  switch (routed.kind) {
    case 'store-unavailable':
    case 'unavailable':
      log(context, 'shipping.carrier-booking', { outcome: routed.kind, sellerOrderId });
      return err(UNAVAILABLE);
    case 'no-fleet':
      log(context, 'shipping.carrier-booking', { outcome: 'no-carrier', sellerOrderId });
      return ok('no-carrier');
    case 'refused':
      log(context, 'shipping.carrier-booking', { outcome: 'refused', sellerOrderId });
      return ok('refused');
    case 'unknown':
      log(context, 'shipping.carrier-booking', {
        outcome: 'unknown',
        fleet: routed.fleet,
        sellerOrderId,
      });
      return ok('unknown');
    case 'booked':
      break;
  }
  // A booking that replaced the fleet the buyer was charged for: the platform absorbs what the
  // booked fleet costs above the quote the buyer paid; the buyer is never charged more. A
  // difference above the Market's cap, or a price that cannot be read, is flagged for an admin.
  let fallback: DeliveryFallbackRecord | null = null;
  if (charged.charged !== null && charged.charged.fleet !== routed.fleet) {
    const bookedPrice = await bookedPriceOf(
      deps,
      context,
      deps.fleets.get(routed.fleet),
      routed.answer.price,
      routedRequest,
    );
    const capMinor = limits.fallbackCapMinor;
    const assessed = assessFallback({
      chargedQuote: charged.charged.quote,
      bookedPrice,
      capMinor,
    });
    fallback = {
      sellerOrderId,
      chargedFleet: charged.charged.fleet,
      bookedFleet: routed.fleet,
      chargedQuote: charged.charged.quote,
      bookedPrice: assessed.kind === 'known' ? bookedPrice : null,
      difference: assessed.kind === 'known' ? assessed.difference : null,
      capMinor,
      overCap: assessed.overCap,
      recordedAt: deps.clock.now(),
    };
  }
  // A rebook to the fleet the buyer was charged for leaves nothing to absorb: the earlier fallback
  // row, when there was one, is rewritten to say so.
  if (rebook && fallback === null && charged.charged !== null) {
    const previous = await deps.unitOfWork.run(
      market,
      async () => ok(await deps.ledger.findFallback(market, sellerOrderId)),
      { readOnly: true },
    );
    if (previous.ok && previous.value !== null) {
      fallback = {
        sellerOrderId,
        chargedFleet: charged.charged.fleet,
        bookedFleet: routed.fleet,
        chargedQuote: charged.charged.quote,
        bookedPrice: charged.charged.quote,
        difference: money(0n, charged.charged.quote.currency),
        capMinor: limits.fallbackCapMinor,
        overCap: false,
        recordedAt: deps.clock.now(),
      };
    }
  }
  const booking = newBooking({
    id: deps.ids.next<'CarrierBooking'>(),
    sellerOrderId,
    orderId,
    sellerId,
    fleet: routed.fleet,
    carrierReference: routed.answer.carrierReference,
    carrierStatus: routed.answer.carrierStatus,
    trackingUrl: routed.answer.trackingUrl,
    chargedQuote: charged.charged?.quote ?? null,
    now: deps.clock.now(),
  });
  // Set when another call stored another delivery first: this one is dropped at its fleet below.
  let beaten = false;
  const stored = await deps.unitOfWork.run<CarrierBookingOutcome, CarrierDeliveryFailure>(
    market,
    async () => {
      beaten = false;
      await deps.bookings.clearAttempt(market, sellerOrderId);
      // The old booking is closed in the same unit that stores the new one: a webhook of the old
      // delivery finds no live booking (and is refused), and one that moved it first makes this a
      // conflict that stores nothing.
      if (rebook && old !== null) {
        const current = await deps.bookings.findBySellerOrder(market, sellerOrderId);
        if (current === null || current.id !== old.id || current.version !== old.version) {
          return err(UNAVAILABLE);
        }
        if ((await deps.bookings.supersede(market, old.id, deps.clock.now())) === 'stale') {
          return err(UNAVAILABLE);
        }
      }
      // A concurrent call booked the same reference first: the fleet holds one delivery.
      if ((await deps.bookings.insert(market, booking)) === 'exists') {
        const first = await deps.bookings.findBySellerOrder(market, sellerOrderId);
        beaten =
          first !== null &&
          (first.fleet !== booking.fleet || first.carrierReference !== booking.carrierReference);
        // A rebook never answers already-booked: the unit would commit with the old booking closed
        // and no live one, so the whole unit is rolled back instead.
        return rebook ? err(UNAVAILABLE) : ok('already-booked');
      }
      if (fallback !== null) {
        if (rebook) await deps.ledger.replaceFallback(market, fallback);
        else await deps.ledger.recordFallback(market, fallback);
      }
      try {
        await deps.outbox.append(context, [
          progressed(booking),
          ...(fallback !== null && fallback.overCap
            ? [
                DeliveryFallbackOverCap.record({
                  aggregateId: sellerOrderId,
                  aggregateVersion: 1,
                  occurredAt: booking.updatedAt,
                  payload: { orderId, sellerOrderId, sellerId },
                }),
              ]
            : []),
        ]);
      } catch (error) {
        if (error instanceof OutboxWriteRefusedError) return err(UNAVAILABLE);
        throw error;
      }
      return ok('booked');
    },
  );
  log(context, 'shipping.carrier-booking', {
    outcome: stored.ok ? stored.value : stored.error.code,
    fleet: routed.fleet,
    sellerOrderId,
    bookingId: booking.id,
    ...(fallback === null
      ? {}
      : { fallbackFrom: fallback.chargedFleet, fallbackOverCap: fallback.overCap }),
  });
  // A rebook stored nothing (a concurrent change, or the unit failed) after the new fleet took the
  // parcel, or another call's delivery is the stored one: the new delivery is dropped at its fleet.
  if ((rebook && !stored.ok) || beaten) await dropUnstored(deps, context, booking);
  return stored;
}

/**
 * Drops a delivery that this call booked and could not store, unless it is the stored one: a fleet
 * that dedupes gives two calls the same delivery. When the store does not answer nothing is dropped,
 * as it may be the live one.
 */
async function dropUnstored(
  deps: ShippingDependencies,
  context: CallContext,
  { sellerOrderId, fleet, carrierReference }: CarrierBooking,
): Promise<void> {
  const { market } = context;
  const live = await deps.unitOfWork
    .run(market, async () => ok(await deps.bookings.findBySellerOrder(market, sellerOrderId)), {
      readOnly: true,
    })
    .catch(() => err(UNAVAILABLE));
  if (live.ok && live.value?.fleet === fleet && live.value.carrierReference === carrierReference) {
    return;
  }
  const dropped = live.ok ? await deps.fleets.get(fleet)?.cancel(market, carrierReference) : null;
  if (dropped?.ok === true) return;
  // The courier may still come: an operator must cancel it there.
  logger.error({
    msg: 'shipping.unstored-delivery-not-cancelled',
    fleet,
    carrierReference,
    sellerOrderId,
    marketId: market.marketId,
    correlationId: context.correlationId,
  });
}

/** The try an admin asked the courier about; null when none is named, undefined when malformed. */
function askedOf(raw: unknown): OpenAttempt | null | undefined {
  if (raw === undefined || raw === null) return null;
  const { fleet, askedAt } = raw as { readonly fleet?: unknown; readonly askedAt?: unknown };
  if (!isFleetCode(fleet) || typeof askedAt !== 'string' || askedAt.length > 40) return undefined;
  try {
    return { fleet, at: Temporal.Instant.from(askedAt) };
  } catch {
    return undefined;
  }
}

/**
 * `clear-carrier-attempt`: an admin asked the courier and it holds nothing, so the note of the
 * unanswered try goes and the seller order may be booked again. Only the try the admin names is
 * forgotten: another one is answered with its courier and time, and stays. Refused while a delivery
 * still moves. Repeating it changes nothing. Books and cancels nothing.
 */
export async function clearCarrierAttempt(
  deps: ShippingDependencies,
  context: CallContext,
  input: { readonly sellerOrderId: unknown; readonly asked: unknown },
): Promise<Result<'cleared', ClearCarrierAttemptFailure>> {
  const sellerOrderId = idOf<'SellerOrder'>(input?.sellerOrderId);
  const asked = askedOf(input?.asked);
  if (sellerOrderId === null || asked === undefined) {
    const path = sellerOrderId === null ? 'sellerOrderId' : 'attempt';
    return err({ code: 'validation.failed', fields: [{ path, code: 'format' }] });
  }
  const { market } = context;
  const done = await deps.unitOfWork.run<'cleared', ClearCarrierAttemptFailure>(
    market,
    async () => {
      const booking = await deps.bookings.findBySellerOrder(market, sellerOrderId);
      if (
        booking !== null &&
        booking.progress !== 'exception' &&
        booking.progress !== 'cancelled'
      ) {
        return err({ code: 'shipping.rebook-not-allowed' } as const);
      }
      const open = await deps.bookings.openAttempt(market, sellerOrderId);
      if (open === null) return ok('cleared' as const);
      const named = asked !== null && asked.fleet === open.fleet && asked.at.equals(open.at);
      if (!named) {
        const openTry = { fleet: open.fleet, askedAt: open.at.toString() };
        return err({ code: 'shipping.carrier-attempt-open', openTry } as const);
      }
      // A new try between the read and here keeps its note.
      if (!(await deps.bookings.forgetAttempt(market, sellerOrderId, open))) {
        return err(UNAVAILABLE);
      }
      await deps.audit.record(
        context,
        CarrierAttemptCleared.entry(sellerOrderId, {
          before: { fleet: auditCode(open.fleet), askedAt: open.at },
        }),
      );
      return ok('cleared' as const);
    },
  );
  log(context, 'shipping.carrier-attempt-clear', {
    outcome: done.ok ? done.value : done.error.code,
    sellerOrderId,
    ...(asked === null ? {} : { fleet: asked.fleet }),
  });
  return done;
}

/** `carrier-shipment`: the carrier delivery of a seller order, for ordering. */
export async function readCarrierShipment(
  deps: ShippingDependencies,
  context: CallContext,
  input: { readonly sellerOrderId: unknown },
): Promise<Result<CarrierShipment, CarrierDeliveryFailure>> {
  const sellerOrderId = idOf<'SellerOrder'>(input?.sellerOrderId);
  if (sellerOrderId === null) {
    return err({ code: 'validation.failed', fields: [{ path: 'sellerOrderId', code: 'format' }] });
  }
  const { market } = context;
  const found = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.bookings.findBySellerOrder(market, sellerOrderId)),
    { readOnly: true },
  );
  if (!found.ok) return err(UNAVAILABLE);
  const booking = found.value;
  if (booking === null) return err({ code: 'shipping.carrier-delivery-not-found' });
  return ok({
    sellerOrderId: booking.sellerOrderId,
    carrierName: deps.carrierPolicy.fleetDisplayName(market, booking.fleet),
    trackingRef: booking.carrierReference,
    // Checked again on the way out: only a plain https link ever leaves shipping.
    trackingUrl: safeTrackingUrl(booking.trackingUrl),
    progress: booking.progress,
  });
}

/** The most seller orders one tracking-link read takes: an order has a handful of parts. */
const MAX_TRACKING_LINKS = 50;

/**
 * `carrier-tracking-links`: the https tracking links of the carrier deliveries of some seller
 * orders of one order (a map of the seller order id to the link), for the buyer's own order
 * page. Only a customer may ask, and a link is returned only when the booking belongs to that
 * order, so shipping does not rely on the caller alone for ownership: an id of another order
 * answers nothing. A seller order with no carrier delivery, or none with a link, is absent;
 * nothing else of the booking leaves.
 */
export async function readTrackingLinks(
  deps: ShippingDependencies,
  context: CallContext,
  input: { readonly orderId: unknown; readonly sellerOrderIds: unknown },
): Promise<
  Result<
    ReadonlyMap<string, string>,
    | { readonly code: 'access.denied' }
    | { readonly code: 'validation.failed' }
    | { readonly code: 'shipping.unavailable' }
  >
> {
  const actor = context.actor;
  if (actor.kind !== 'authenticated' || actor.population !== 'customer') {
    return err({ code: 'access.denied' });
  }
  const orderId = idOf<'Order'>(input?.orderId);
  if (orderId === null) return err({ code: 'validation.failed' });
  const raw = input?.sellerOrderIds;
  if (!Array.isArray(raw) || raw.length > MAX_TRACKING_LINKS) {
    return err({ code: 'validation.failed' });
  }
  const ids: Id<'SellerOrder'>[] = [];
  for (const value of raw as unknown[]) {
    const id = idOf<'SellerOrder'>(value);
    if (id === null) return err({ code: 'validation.failed' });
    ids.push(id);
  }
  const { market } = context;
  const found = await deps.unitOfWork.run(
    market,
    async () => {
      const links = new Map<string, string>();
      for (const id of ids) {
        const booking = await deps.bookings.findBySellerOrder(market, id);
        if (booking === null || booking.orderId !== orderId) continue;
        const url = safeTrackingUrl(booking.trackingUrl);
        if (url !== null) links.set(booking.sellerOrderId, url);
      }
      return ok(links as ReadonlyMap<string, string>);
    },
    { readOnly: true },
  );
  return found.ok ? found : err({ code: 'shipping.unavailable' });
}

/**
 * `delivery-delays`: the seller orders of one order whose courier will be late, with the new time,
 * for the buyer's own order page and the seller's. A customer or a seller asks; a delay is answered
 * only when the booking belongs to that order and, for a seller, to that seller. A delivery that is
 * on time, over, or without a courier is absent. Nothing else of the booking leaves.
 */
export async function readDeliveryDelays(
  deps: ShippingDependencies,
  context: CallContext,
  input: { readonly orderId: unknown; readonly sellerOrderIds: unknown },
): Promise<
  Result<
    ReadonlyMap<string, DeliveryDelayView>,
    | { readonly code: 'access.denied' }
    | { readonly code: 'validation.failed' }
    | { readonly code: 'shipping.unavailable' }
  >
> {
  const { actor, market } = context;
  if (
    actor.kind !== 'authenticated' ||
    (actor.population !== 'customer' && actor.population !== 'seller')
  ) {
    return err({ code: 'access.denied' });
  }
  const orderId = idOf<'Order'>(input?.orderId);
  const raw = input?.sellerOrderIds;
  if (orderId === null || !Array.isArray(raw) || raw.length > MAX_TRACKING_LINKS) {
    return err({ code: 'validation.failed' });
  }
  const ids: Id<'SellerOrder'>[] = [];
  for (const value of raw as unknown[]) {
    const id = idOf<'SellerOrder'>(value);
    if (id === null) return err({ code: 'validation.failed' });
    ids.push(id);
  }
  const found = await deps.unitOfWork.run(
    market,
    async () => {
      const late: CarrierBooking[] = [];
      for (const id of ids) {
        const booking = await deps.bookings.findBySellerOrder(market, id);
        if (booking === null || booking.orderId !== orderId) continue;
        if (actor.population === 'seller' && booking.sellerId !== actor.sellerId) continue;
        if (openDelay(booking) !== null) late.push(booking);
      }
      return ok(late);
    },
    { readOnly: true },
  );
  if (!found.ok) return err({ code: 'shipping.unavailable' });
  const zoneOf = await deliveryZones(
    deps,
    context,
    found.value.map((booking) => booking.sellerId),
  );
  return ok(
    new Map(
      found.value.flatMap((booking) =>
        booking.delay === null
          ? []
          : [[booking.sellerOrderId, delayView(booking.delay, zoneOf(booking.sellerId))] as const],
      ),
    ),
  );
}

/**
 * `signal-carrier-ready`: the seller has the parcel ready, so the fleet that holds the delivery is
 * told, while it still waits for its pickup. A fleet without such a signal, and a refusal (picked up
 * meanwhile, or unknown there), is `not-needed`: the delivery goes on as it is. Stores nothing.
 */
export async function signalCarrierReady(
  deps: ShippingDependencies,
  context: CallContext,
  input: { readonly sellerOrderId: unknown },
): Promise<Result<'signalled' | 'not-needed', CarrierDeliveryFailure>> {
  const sellerOrderId = idOf<'SellerOrder'>(input?.sellerOrderId);
  if (sellerOrderId === null) {
    return err({ code: 'validation.failed', fields: [{ path: 'sellerOrderId', code: 'format' }] });
  }
  const { market } = context;
  const found = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.bookings.findBySellerOrder(market, sellerOrderId)),
    { readOnly: true },
  );
  if (!found.ok) return err(UNAVAILABLE);
  const booking = found.value;
  if (booking === null || booking.progress !== 'booked') return ok('not-needed');
  const gateway = deps.fleets.get(booking.fleet);
  if (gateway?.ready === undefined) return ok('not-needed');
  const answer = await gateway.ready(market, booking.carrierReference);
  log(context, 'shipping.carrier-ready', {
    outcome: answer.ok ? answer.value : answer.error.code,
    fleet: booking.fleet,
    sellerOrderId,
  });
  if (answer.ok) return ok('signalled');
  return answer.error.code === 'carrier.refused' ? ok('not-needed') : err(UNAVAILABLE);
}

/**
 * `cancel-carrier-delivery`: asks the fleet that holds the booking to drop a delivery not yet
 * picked up, then stores the cancellation (the fleet's own webhook may have stored it first).
 * A refusal means the fleet can no longer cancel it (picked up meanwhile) when the fleet dedupes;
 * from a fleet that cannot, a refusal is ambiguous (a lost first answer comes back refused on the
 * retry), so it answers `unknown` and ordering records it for an admin to check.
 */
export async function cancelCarrierDelivery(
  deps: ShippingDependencies,
  context: CallContext,
  input: { readonly sellerOrderId: unknown },
): Promise<Result<'cancelled' | 'not-cancellable' | 'none' | 'unknown', CarrierDeliveryFailure>> {
  const sellerOrderId = idOf<'SellerOrder'>(input?.sellerOrderId);
  if (sellerOrderId === null) {
    return err({ code: 'validation.failed', fields: [{ path: 'sellerOrderId', code: 'format' }] });
  }
  const { market } = context;
  const found = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.bookings.findBySellerOrder(market, sellerOrderId)),
    { readOnly: true },
  );
  if (!found.ok) return err(UNAVAILABLE);
  const booking = found.value;
  if (booking === null) return ok('none');
  if (booking.progress === 'cancelled') return ok('cancelled');
  if (booking.progress !== 'booked') return ok('not-cancellable');

  const gateway = deps.fleets.get(booking.fleet);
  if (gateway === undefined) return err(UNAVAILABLE);
  const answer = await gateway.cancel(market, booking.carrierReference);
  if (!answer.ok) {
    log(context, 'shipping.carrier-cancel', {
      outcome: answer.error.code,
      fleet: booking.fleet,
      sellerOrderId,
    });
    if (answer.error.code === 'carrier.refused') {
      return ok(gateway.dedupes(market) ? 'not-cancellable' : 'unknown');
    }
    if (answer.error.code === 'carrier.unauthorized') {
      logger.warn({
        msg: 'shipping.fleet-unauthorized',
        fleet: booking.fleet,
        call: 'cancel',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    return err(UNAVAILABLE);
  }
  const now = deps.clock.now();
  return deps.unitOfWork.run<'cancelled' | 'not-cancellable', CarrierDeliveryFailure>(
    market,
    async () => {
      const current = await deps.bookings.findBySellerOrder(market, sellerOrderId);
      if (current === null) return err(UNAVAILABLE);
      const cancelled = advanceBooking(
        current,
        { progress: 'cancelled', carrierStatus: answer.value.carrierStatus },
        now,
      );
      if (cancelled === null) {
        return ok(current.progress === 'cancelled' ? 'cancelled' : 'not-cancellable');
      }
      if ((await deps.bookings.save(market, cancelled, current.version)) !== 'saved') {
        return err(UNAVAILABLE);
      }
      await deps.outbox.append(context, [progressed(cancelled)]);
      return ok('cancelled');
    },
  );
}

export interface ReceiveWebhookInput {
  /** The exact bytes of the request body. */
  readonly payload: Uint8Array;
  readonly timestamp: unknown;
  readonly signature: unknown;
  /** The caller's address (ADR-0037), kept with a security event when the signature fails. */
  readonly clientAddress?: string | null;
}

/** What the receiver did with a verified event; every one answers 200. */
export type ReceiveWebhookOutcome = 'applied' | 'unchanged' | 'duplicate' | 'ignored';

export type ReceiveWebhookFailure =
  | { readonly code: 'validation.failed' }
  /** No webhook secret for the Market: the carrier retries later (503). */
  | { readonly code: 'shipping.webhook-unavailable' }
  | { readonly code: 'shipping.signature-invalid' }
  /** Signed, but about another Market or for a delivery of another reference. */
  | { readonly code: 'shipping.event-refused' }
  /** No booking (yet) for the reference: the carrier retries, so a race with booking settles. */
  | { readonly code: 'shipping.carrier-delivery-not-found' };

/**
 * A carrier webhook whose signature failed is a security event (SOC package 1), recorded in a
 * unit of its own. A failure to record it is logged and does not change the answer.
 */
async function recordSignatureFailure(
  deps: ShippingDependencies,
  context: CallContext,
  clientAddress: string | null,
): Promise<void> {
  try {
    await deps.unitOfWork.run(context.market, async () => {
      await deps.securityEvents.record(
        context,
        CarrierWebhookSignatureFailed.event({
          ip: clientAddress,
          payload: { carrier: 'mondapac-drive' },
        }),
      );
      return ok(undefined);
    });
  } catch {
    logger.warn({
      msg: 'shipping.carrier-webhook.security-event-failed',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}

/** A verified charge of Drive's: taken once by its event, and stored once by its own id. */
async function receiveCharge(
  deps: ShippingDependencies,
  context: CallContext,
  event: DriveCharged,
  now: Temporal.Instant,
): Promise<Result<ReceiveWebhookOutcome, ReceiveWebhookFailure>> {
  const { market } = context;
  if (event.charge.amount.currency !== deps.policy.currency(market)) {
    return err({ code: 'shipping.event-refused' });
  }
  const limits = await limitsOrUnreadable(deps, context);
  // The carrier sends it again.
  if (limits === UNREADABLE) return err({ code: 'shipping.webhook-unavailable' });
  const stored = await deps.unitOfWork.run<
    { readonly outcome: ReceiveWebhookOutcome; readonly charges: readonly BookedCharge[] },
    ReceiveWebhookFailure
  >(market, async () => {
    const booking = await deps.bookings.findChargeable(market, 'mondapac_drive', event.deliveryId);
    if (booking === null) return err({ code: 'shipping.carrier-delivery-not-found' });
    if (booking.sellerOrderId !== event.externalReference) {
      return err({ code: 'shipping.event-refused' });
    }
    const taken = await deps.bookings.recordEvent(market, {
      eventId: event.eventId,
      carrier: 'mondapac_drive',
      receivedAt: now,
    });
    if (taken === 'duplicate') return ok({ outcome: 'duplicate', charges: [] });
    const charge = await storeCharge(deps, context, booking, event.charge, limits, now);
    return ok({
      outcome: charge.recorded ? 'applied' : 'unchanged',
      charges: charge.charges,
    });
  });
  if (!stored.ok) return stored;
  if (event.total !== null && stored.value.outcome !== 'duplicate') {
    warnOfTotal(context, event, event.total, stored.value.charges);
  }
  return ok(stored.value.outcome);
}

/**
 * `receive-carrier-webhook`: the signature is checked on the raw bytes (HMAC with timestamp,
 * within the replay window) before anything is read. A status event is taken once by its id
 * (`shipping.carrier_events`), in the same unit as the booking change and its event, so a
 * repeat changes nothing. Progress only moves forward (`advanceBooking`). A delay event goes the
 * same way and changes the delay only (`delayBooking`): never a status, and no event of ours. A charge
 * goes to `carrier-charge-flow`: it changes no booking, so one an admin replaced takes it too.
 */
export async function receiveCarrierWebhook(
  deps: ShippingDependencies,
  context: CallContext,
  input: ReceiveWebhookInput,
): Promise<Result<ReceiveWebhookOutcome, ReceiveWebhookFailure>> {
  const { market } = context;
  if (!deps.webhookSignature.configuredFor(market.marketId)) {
    return err({ code: 'shipping.webhook-unavailable' });
  }
  if (!(input?.payload instanceof Uint8Array)) return err({ code: 'validation.failed' });
  const signed = deps.webhookSignature.verify(market.marketId, input.payload, {
    timestamp: input.timestamp,
    signature: input.signature,
  });
  if (!signed) {
    await recordSignatureFailure(deps, context, input.clientAddress ?? null);
    return err({ code: 'shipping.signature-invalid' });
  }
  const now = deps.clock.now();
  const parsed = parseDriveWebhook(input.payload, now);
  if (parsed.kind === 'invalid') return err({ code: 'validation.failed' });
  if (parsed.kind === 'other') return ok('ignored');
  if (parsed.kind === 'unknown-charge') {
    logger.warn({
      msg: 'shipping.carrier-charge-unknown-kind',
      fleet: 'mondapac_drive',
      carrierReference: parsed.deliveryId,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok('ignored');
  }
  const event = parsed.event;
  if (event.marketId !== market.marketId) return err({ code: 'shipping.event-refused' });
  if (parsed.kind === 'charged') return receiveCharge(deps, context, parsed.event, now);
  const sellerOrderId = event.externalReference as Id<'SellerOrder'>;

  return deps.unitOfWork.run<ReceiveWebhookOutcome, ReceiveWebhookFailure>(market, async () => {
    const booking = await deps.bookings.findBySellerOrder(market, sellerOrderId);
    if (booking === null) return err({ code: 'shipping.carrier-delivery-not-found' });
    // This route is Drive's: an event never moves another fleet's booking.
    if (booking.fleet !== 'mondapac_drive' || booking.carrierReference !== event.deliveryId)
      return err({ code: 'shipping.event-refused' });
    const taken = await deps.bookings.recordEvent(market, {
      eventId: event.eventId,
      carrier: 'mondapac_drive',
      receivedAt: now,
    });
    if (taken === 'duplicate') return ok('duplicate');
    let advanced: CarrierBooking | null;
    if (parsed.kind === 'delayed') {
      advanced = delayBooking(booking, parsed.event.delay);
    } else {
      // The common status first (Drive's words stop here).
      const { status, proof, occurredAt } = parsed.event;
      const fleetStatus = toFleetStatus(status);
      // A status this version does not know yet is taken (so it is not sent again) and ignored.
      if (fleetStatus === null) return ok('ignored');
      advanced = advanceBooking(
        booking,
        {
          progress: progressOfFleetStatus(fleetStatus),
          carrierStatus: status,
          // Drive can send the courier back to the door after DELIVERY_FAILED.
          timed: { occurredAt },
          ...(proof === null ? {} : { proof }),
        },
        now,
      );
    }
    if (advanced === null) return ok('unchanged');
    if ((await deps.bookings.save(market, advanced, booking.version)) !== 'saved') {
      // A concurrent event moved it: commit nothing, the carrier sends this one again.
      throw new Error('receive-carrier-webhook: the booking changed meanwhile');
    }
    if (advanced.progress !== booking.progress) {
      await deps.outbox.append(context, [progressed(advanced)]);
    }
    return ok('applied');
  });
}
