import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Clock, MarketContext, Result } from '@mondapac/shared-kernel';
import type {
  CarrierBookingAnswer,
  CarrierBookingRequest,
  CarrierChargesPage,
  CarrierFailure,
  CarrierGateway,
  CarrierQuote,
  CarrierQuoteRequest,
  CarrierStop,
} from '../application/ports/carrier-gateway';
import { addressLineOf } from '../domain/carrier-stop';
import type { ReportedCharge } from '../domain/carrier-charge';
import { parseDriveFeeLine, toFleetStatus } from '../domain/drive-webhook-event';
import type { FleetCapabilities, FleetDeliveryStatus } from '../domain/fleet';
import type { ConfigCarrierPolicy } from './config-carrier-policy';
import type { DriveCallFailure, DriveEndpoint, DriveHttpClient } from './drive-http-client';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STATUS = /^[A-Z][A-Z_]{1,39}$/;
/** Drive's amounts: minor units as decimal text (JSON has no 64-bit integer). */
const AMOUNT = /^(0|[1-9][0-9]{0,15})$/;
const CURRENCY = /^[A-Z]{3}$/;
/** What Drive takes as `dropoff.language`: a language, an optional script and an optional region. */
const DISPLAY_REFERENCE = /^[A-Za-z0-9_#-]{1,32}$/;
const LANGUAGE = /^(?=.{2,12}$)[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|[0-9]{3}))?$/iu;

/**
 * A quote is kept this long per Market, postcode pair, parcel and mode (Hassan, SHP-02/03): a
 * checkout repeated in a loop asks Drive once, not once per attempt. The keys are postcodes and
 * settings only, never personal data. At most {@link QUOTE_CACHE_SIZE} are kept.
 */
export const QUOTE_CACHE_MS = 5 * 60_000;
const QUOTE_CACHE_SIZE = 1000;

/** Lines asked per page: an answer is read up to 64 KB, and Drive's own limit of 200 lines passes it. */
export const CHARGES_PAGE = 100;

const NOT_CONFIGURED: CarrierFailure = Object.freeze({ code: 'carrier.not-configured' as const });
const UNAVAILABLE: CarrierFailure = Object.freeze({ code: 'carrier.unavailable' as const });
const REFUSED: CarrierFailure = Object.freeze({ code: 'carrier.refused' as const });
const NOT_SENT: CarrierFailure = Object.freeze({ code: 'carrier.not-sent' as const });
const UNAUTHORIZED: CarrierFailure = Object.freeze({ code: 'carrier.unauthorized' as const });

/** The adapter's pure mapping of Drive's status words to the common fleet status. */
export { toFleetStatus };

const failureOf = (error: DriveCallFailure): CarrierFailure =>
  error === 'refused'
    ? REFUSED
    : error === 'unauthorized'
      ? UNAUTHORIZED
      : error === 'not-sent'
        ? NOT_SENT
        : UNAVAILABLE;

/** Drive's parcel: size and temperature only (its schema rejects any other field). */
const parcelBody = (parcel: CarrierBookingRequest['parcel']) => ({
  weightGrams: parcel.weightGrams,
  volumeLitres: parcel.volumeLitres,
  temperature: parcel.temperature,
});

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A stop as Drive's `createDeliveryBody` takes it (Drive geocodes the address itself). */
const stopBody = (stop: CarrierStop) => ({
  address: addressLineOf(stop),
  postcode: stop.postcode,
  contactName: stop.contactName,
  contactPhone: stop.contactPhone,
  ...(stop.notes === null ? {} : { notes: stop.notes }),
});

/** An amount of Drive's (`{ amount, currency }`), or null when it is not one. */
function moneyOf(value: unknown): CarrierQuote['price'] | null {
  if (!isObject(value)) return null;
  const { amount, currency } = value;
  if (typeof amount !== 'string' || !AMOUNT.test(amount)) return null;
  if (typeof currency !== 'string' || !CURRENCY.test(currency)) return null;
  return { amount: BigInt(amount), currency };
}

/** Drive's quote answer as its total, estimate and expiry; every other field is dropped. */
function quoteOf(body: unknown): CarrierQuote | null {
  if (!isObject(body)) return null;
  const price = moneyOf(body.total);
  if (price === null) return null;
  // Minutes until the drop-off; null for a scheduled trip, whose window is the promise.
  const eta = body.dropoffEtaMinutes;
  const expires = typeof body.expiresAt === 'string' ? body.expiresAt : null;
  let expiresAt: Temporal.Instant | null = null;
  if (expires !== null) {
    try {
      expiresAt = Temporal.Instant.from(expires);
    } catch {
      expiresAt = null;
    }
  }
  return {
    price,
    etaMinutes:
      typeof eta === 'number' && Number.isInteger(eta) && eta >= 0 && eta <= 10_080 ? eta : null,
    expiresAt,
  };
}

/**
 * Drive's answer as a delivery id, its status, its link and the price it was booked at
 * (`quote.total`, priced from the full addresses, so it may differ from the checkout's quote). The
 * answer also echoes both stops, which never leave this function. An answer for another reference
 * is not one.
 */
function deliveryOf(body: unknown, externalReference: string | null): CarrierBookingAnswer | null {
  if (!isObject(body)) return null;
  const { id, status } = body;
  if (typeof id !== 'string' || !UUID.test(id) || typeof status !== 'string') return null;
  if (!STATUS.test(status)) return null;
  if (externalReference !== null && body.externalReference !== externalReference) return null;
  const link = typeof body.trackingUrl === 'string' ? body.trackingUrl : null;
  return {
    carrierReference: id,
    carrierStatus: status,
    trackingUrl: link !== null && /^https:\/\/[^\s]{1,500}$/u.test(link) ? link : null,
    price: isObject(body.quote) ? moneyOf(body.quote.total) : null,
  };
}

/**
 * The Mondapac Drive adapter of the carrier port (SHP-02/03; Drive ADR-0001 decision 3). Books
 * with `POST /delivery/deliveries`, idempotent on the merchant and the seller order id as
 * `externalReference` (a repeat answers 200 with the first delivery); cancels with
 * `POST /delivery/deliveries/:id/cancel`. The merchant is the API key's (Drive takes no merchant
 * field). The endpoint comes from the Market's carrier settings, the API key from the
 * panel or the server's environment.
 */
export class MondapacDriveCarrier implements CarrierGateway {
  readonly #quotes = new Map<string, { readonly at: number; readonly quote: CarrierQuote }>();

  readonly fleet = 'mondapac_drive' as const;

  constructor(
    private readonly policy: ConfigCarrierPolicy,
    private readonly http: DriveHttpClient,
    private readonly clock: Clock,
  ) {}

  reachable(market: MarketContext): boolean {
    return this.capabilities(market) !== null;
  }

  dedupes(): boolean {
    return true;
  }

  capabilities(market: MarketContext): FleetCapabilities | null {
    return this.policy.driveCapabilities(market.marketId);
  }

  async book(
    market: MarketContext,
    request: CarrierBookingRequest,
  ): Promise<Result<CarrierBookingAnswer, CarrierFailure>> {
    const target = this.target(market);
    if (target === null) return err(NOT_CONFIGURED);
    const answer = await this.http.post(
      target.endpoint,
      '/delivery/deliveries',
      {
        externalReference: request.externalReference,
        // What Drive's SMS and tracking page show instead of our id; one Drive would refuse is left out.
        ...(request.displayReference != null && DISPLAY_REFERENCE.test(request.displayReference)
          ? { displayReference: request.displayReference }
          : {}),
        pickup: stopBody(request.pickup),
        dropoff: {
          ...stopBody(request.dropoff),
          // A tag Drive would refuse is left out: the buyer then gets the Market's language.
          ...(request.dropoffLanguage != null && LANGUAGE.test(request.dropoffLanguage)
            ? { language: request.dropoffLanguage }
            : {}),
        },
        parcel: parcelBody(request.parcel),
        mode: request.mode,
        // Without it Drive would add the Market's usual preparation time to a parcel that is ready.
        ...(request.ready === true ? { prepMinutes: 0 } : {}),
        // What the buyer paid, for the settlement only: Drive's own price is what it costs.
        ...(request.buyerPaid == null ? {} : { checkoutFee: request.buyerPaid.amount.toString() }),
        ...(request.window === null
          ? {}
          : {
              window: {
                start: request.window.start.toString(),
                end: request.window.end.toString(),
              },
            }),
      },
      'book',
    );
    if (!answer.ok) return err(failureOf(answer.error));
    const delivery = deliveryOf(answer.value.body, request.externalReference);
    return delivery === null ? err(UNAVAILABLE) : ok(delivery);
  }

  async quote(
    market: MarketContext,
    request: CarrierQuoteRequest,
  ): Promise<Result<CarrierQuote, CarrierFailure>> {
    const target = this.target(market);
    if (target === null) return err(NOT_CONFIGURED);
    const body = {
      // Drive locates a stop from a point or an address; the postcode is given as both fields.
      pickup: { postcode: request.pickup.postcode, address: request.pickup.postcode },
      dropoff: { postcode: request.dropoff.postcode, address: request.dropoff.postcode },
      parcel: parcelBody(request.parcel),
      mode: request.mode,
    };
    const key = `${market.marketId}|${JSON.stringify(body)}`;
    const now = this.clock.now().epochMilliseconds;
    const cached = this.#quotes.get(key);
    if (
      cached !== undefined &&
      now - cached.at < QUOTE_CACHE_MS &&
      // Drive's own validity is a setting of Drive's and may be shorter than the cache.
      (cached.quote.expiresAt === null || cached.quote.expiresAt.epochMilliseconds > now)
    ) {
      return ok(cached.quote);
    }
    const answer = await this.http.post(target.endpoint, '/delivery/quotes', body, 'quote');
    if (!answer.ok) return err(failureOf(answer.error));
    const quote = quoteOf(answer.value.body);
    if (quote === null) return err(UNAVAILABLE);
    this.#quotes.delete(key);
    if (this.#quotes.size >= QUOTE_CACHE_SIZE) {
      // The oldest entry goes first: a Map iterates in insertion order.
      this.#quotes.delete(this.#quotes.keys().next().value!);
    }
    this.#quotes.set(key, { at: now, quote });
    return ok(quote);
  }

  async cancel(
    market: MarketContext,
    carrierReference: string,
  ): Promise<Result<{ readonly carrierStatus: string }, CarrierFailure>> {
    const target = this.target(market);
    if (target === null) return err(NOT_CONFIGURED);
    if (!UUID.test(carrierReference)) return err(REFUSED);
    const answer = await this.http.post(
      target.endpoint,
      `/delivery/deliveries/${carrierReference}/cancel`,
      { reason: 'Cancelled by the marketplace' },
      'cancel',
    );
    if (!answer.ok) return err(failureOf(answer.error));
    const delivery = deliveryOf(answer.value.body, null);
    if (delivery === null || delivery.carrierReference !== carrierReference)
      return err(UNAVAILABLE);
    return ok({ carrierStatus: delivery.carrierStatus });
  }

  async ready(
    market: MarketContext,
    carrierReference: string,
  ): Promise<Result<'recorded', CarrierFailure>> {
    const target = this.target(market);
    if (target === null) return err(NOT_CONFIGURED);
    if (!UUID.test(carrierReference)) return err(REFUSED);
    const answer = await this.http.post(
      target.endpoint,
      `/delivery/deliveries/${carrierReference}/ready`,
      undefined,
      'ready',
    );
    if (!answer.ok) return err(failureOf(answer.error));
    const body = answer.value.body;
    return isObject(body) && body.deliveryId === carrierReference
      ? ok('recorded')
      : err(UNAVAILABLE);
  }

  async status(
    market: MarketContext,
    carrierReference: string,
  ): Promise<
    Result<{ readonly status: FleetDeliveryStatus; readonly carrierStatus: string }, CarrierFailure>
  > {
    const target = this.target(market);
    if (target === null) return err(NOT_CONFIGURED);
    if (!UUID.test(carrierReference)) return err(REFUSED);
    // `GET /delivery/deliveries/:id` answers the delivery as a booking does.
    const answer = await this.http.get(target.endpoint, `/delivery/deliveries/${carrierReference}`);
    if (!answer.ok) return err(failureOf(answer.error));
    const delivery = deliveryOf(answer.value.body, null);
    if (delivery === null || delivery.carrierReference !== carrierReference)
      return err(UNAVAILABLE);
    const status = toFleetStatus(delivery.carrierStatus);
    // A word this version does not know is not a status: the caller keeps what it has.
    return status === null
      ? err(UNAVAILABLE)
      : ok({ status, carrierStatus: delivery.carrierStatus });
  }

  async charges(
    market: MarketContext,
    from: { readonly recordedFrom: Temporal.Instant | null; readonly after: string | null },
  ): Promise<Result<CarrierChargesPage, CarrierFailure>> {
    const target = this.target(market);
    if (target === null) return err(NOT_CONFIGURED);
    const query = new URLSearchParams({ limit: String(CHARGES_PAGE) });
    if (from.recordedFrom !== null) query.set('recordedFrom', from.recordedFrom.toString());
    if (from.after !== null) query.set('after', from.after);
    const answer = await this.http.get(
      target.endpoint,
      `/billing/fee-lines?${query.toString()}`,
      'charges',
    );
    if (!answer.ok) return err(failureOf(answer.error));
    const { body } = answer.value;
    if (!isObject(body) || !Array.isArray(body.lines)) return err(UNAVAILABLE);
    const { next } = body;
    if (next !== null && (typeof next !== 'string' || !UUID.test(next))) return err(UNAVAILABLE);
    const now = this.clock.now();
    const lines: ReportedCharge[] = [];
    for (const value of body.lines as unknown[]) {
      const line = parseDriveFeeLine(value, now);
      if (line !== null && line !== 'unknown-kind') lines.push(line);
    }
    return ok({ lines, unreadable: body.lines.length - lines.length, next });
  }

  /** The endpoint of the Market, or null when the carrier is off for it. */
  private target(market: MarketContext): { readonly endpoint: DriveEndpoint } | null {
    const settings = this.policy.config(market.marketId);
    const apiKey = this.policy.apiKey(market.marketId);
    if (settings === null || apiKey === null) return null;
    return {
      endpoint: {
        baseUrl: settings.baseUrl,
        apiKey,
        marketId: market.marketId,
        timeoutMs: settings.timeoutMs,
        maxAttempts: settings.maxAttempts,
        backoffMs: settings.backoffMs,
        circuit: {
          failureThreshold: settings.circuitBreaker.failureThreshold,
          cooldownMs: settings.circuitBreaker.cooldownSeconds * 1000,
        },
      },
    };
  }
}
