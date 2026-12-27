import { err, ok } from '@mondapac/shared-kernel';
import type { MarketContext, Result } from '@mondapac/shared-kernel';
import type {
  CarrierBookingAnswer,
  CarrierBookingRequest,
  CarrierFailure,
  CarrierGateway,
  CarrierQuote,
  CarrierQuoteRequest,
} from '../application/ports/carrier-gateway';
import type { FleetCapabilities, FleetDeliveryStatus } from '../domain/fleet';
import {
  FAKE_TEST_STATUSES,
  fakeTestFleetStatus,
  type FakeTestStatus,
} from '../domain/fake-test-webhook-event';

/** The words the fake reports, mapped by {@link toFleetStatus}. */
export const FAKE_STATUSES = FAKE_TEST_STATUSES;
type FakeStatus = FakeTestStatus;

/** The fake fleet's pure mapping of its own status words to the common fleet status. */
export const toFleetStatus = fakeTestFleetStatus;

/**
 * What a Market's `shipping.fleets.fake_test.settings` asks of the fake (the adapter's own
 * non-secret values): `idempotentBooking: false` makes it a fleet that cannot dedupe a repeated
 * booking, and `unavailablePostcodes` (comma-separated) makes every booking to one of those
 * drop-off postcodes fail as a fleet that went quiet (`carrier.unavailable`). So a test Market
 * file can script a booking whose outcome is unknown, in every process that holds the fake.
 */
export interface FakeTestSettings {
  readonly idempotentBooking: boolean | null;
  readonly unavailablePostcodes: readonly string[];
}

const POSTCODE = /^[A-Za-z0-9 -]{3,10}$/;

/** Reads the fake's settings; a value of the wrong shape is ignored (the default holds). */
export function fakeTestSettingsOf(
  settings: Readonly<Record<string, string | number | boolean>> | undefined,
): FakeTestSettings {
  const idempotent = settings?.idempotentBooking;
  const postcodes = settings?.unavailablePostcodes;
  return {
    idempotentBooking: typeof idempotent === 'boolean' ? idempotent : null,
    unavailablePostcodes:
      typeof postcodes === 'string'
        ? postcodes
            .split(',')
            .map((code) => code.trim())
            .filter((code) => POSTCODE.test(code))
        : [],
  };
}

type Call = 'book' | 'quote' | 'cancel' | 'status';

/**
 * A deterministic fleet for tests and development (`fake_test`). Never a real carrier: it is
 * listed only in a Market's `shipping.fleets` for tests (the ZZ fixture) and is left out of a
 * production Stack. Its price and ETA derive from the drop-off postcode, so a test can predict
 * them; it books once per reference; and a test can script the next answer of any call.
 */
export class FakeTestCarrier implements CarrierGateway {
  readonly fleet = 'fake_test' as const;
  /** Every booking request received, in order (the stops are test data). */
  readonly booked: CarrierBookingRequest[] = [];
  readonly cancelled: string[] = [];
  readonly quoted: CarrierQuoteRequest[] = [];
  readonly #byReference = new Map<string, { reference: string; status: FakeStatus }>();
  readonly #scripted = new Map<Call, CarrierFailure[]>();

  /**
   * `capabilitiesOf` answers per Market (null: off); `idempotentBooking: false` makes the fake
   * behave like a fleet that cannot dedupe a repeated booking.
   */
  constructor(
    private readonly capabilitiesOf: (market: MarketContext) => FleetCapabilities | null,
    private readonly options: {
      readonly idempotentBooking?: boolean;
      /** Per Market: the settings of its `fake_test` entry (absent: the defaults). */
      readonly settingsOf?: (market: MarketContext) => FakeTestSettings;
    } = {},
  ) {}

  /** Whether the fake dedupes a repeated booking in this Market. */
  private idempotent(market: MarketContext): boolean {
    return (
      this.options.settingsOf?.(market).idempotentBooking ?? this.options.idempotentBooking ?? true
    );
  }

  /** The next call of that kind fails with `failure` (once each, in order). */
  failNext(call: Call, ...failures: CarrierFailure[]): void {
    this.#scripted.set(call, [...(this.#scripted.get(call) ?? []), ...failures]);
  }

  /** Moves a booked delivery to a status, as a fleet would report it. */
  report(carrierReference: string, status: FakeStatus): void {
    for (const entry of this.#byReference.values()) {
      if (entry.reference === carrierReference) entry.status = status;
    }
  }

  reachable(market: MarketContext): boolean {
    return this.capabilities(market) !== null;
  }

  dedupes(market: MarketContext): boolean {
    return this.idempotent(market);
  }

  capabilities(market: MarketContext): FleetCapabilities | null {
    const declared = this.capabilitiesOf(market);
    if (declared === null) return null;
    return { ...declared, idempotentBooking: this.idempotent(market) };
  }

  private scripted(call: Call): CarrierFailure | null {
    return this.#scripted.get(call)?.shift() ?? null;
  }

  book(
    market: MarketContext,
    request: CarrierBookingRequest,
  ): Promise<Result<CarrierBookingAnswer, CarrierFailure>> {
    if (this.capabilities(market) === null)
      return Promise.resolve(err({ code: 'carrier.not-configured' }));
    this.booked.push(request);
    const failure = this.scripted('book');
    if (failure !== null) return Promise.resolve(err(failure));
    const quiet = this.options.settingsOf?.(market).unavailablePostcodes ?? [];
    if (quiet.includes(request.dropoff.postcode)) {
      return Promise.resolve(err({ code: 'carrier.unavailable' }));
    }
    const idempotent = this.idempotent(market);
    const key = `${market.marketId}|${request.externalReference}`;
    let entry = this.#byReference.get(key);
    if (entry === undefined || !idempotent) {
      entry = {
        reference: `fake-${request.externalReference}${idempotent ? '' : `-${this.#byReference.size}`}`,
        status: 'QUEUED',
      };
      this.#byReference.set(key, entry);
    }
    return Promise.resolve(
      ok({
        carrierReference: entry.reference,
        carrierStatus: entry.status,
        trackingUrl: `https://fake.invalid/track/${entry.reference}`,
      }),
    );
  }

  quote(
    market: MarketContext,
    request: CarrierQuoteRequest,
  ): Promise<Result<CarrierQuote, CarrierFailure>> {
    if (this.capabilities(market) === null)
      return Promise.resolve(err({ code: 'carrier.not-configured' }));
    this.quoted.push(request);
    const failure = this.scripted('quote');
    if (failure !== null) return Promise.resolve(err(failure));
    let spread = 0;
    for (const char of request.dropoff.postcode) spread += char.charCodeAt(0);
    return Promise.resolve(
      ok({
        price: {
          amount: BigInt(1000 + (spread % 500)),
          currency: request.parcel.declaredValue.currency,
        },
        etaMinutes: 30 + (spread % 60),
        expiresAt: null,
      }),
    );
  }

  cancel(
    market: MarketContext,
    carrierReference: string,
  ): Promise<Result<{ readonly carrierStatus: string }, CarrierFailure>> {
    if (this.capabilities(market) === null)
      return Promise.resolve(err({ code: 'carrier.not-configured' }));
    this.cancelled.push(carrierReference);
    const failure = this.scripted('cancel');
    if (failure !== null) return Promise.resolve(err(failure));
    const entry = [...this.#byReference.values()].find((e) => e.reference === carrierReference);
    if (entry === undefined || entry.status === 'ON_ROUTE' || entry.status === 'DONE') {
      return Promise.resolve(err({ code: 'carrier.refused' }));
    }
    entry.status = 'CANCELLED';
    return Promise.resolve(ok({ carrierStatus: 'CANCELLED' }));
  }

  status(
    market: MarketContext,
    carrierReference: string,
  ): Promise<
    Result<{ readonly status: FleetDeliveryStatus; readonly carrierStatus: string }, CarrierFailure>
  > {
    if (this.capabilities(market) === null)
      return Promise.resolve(err({ code: 'carrier.not-configured' }));
    const failure = this.scripted('status');
    if (failure !== null) return Promise.resolve(err(failure));
    const entry = [...this.#byReference.values()].find((e) => e.reference === carrierReference);
    const status = entry === undefined ? null : toFleetStatus(entry.status);
    if (entry === undefined || status === null)
      return Promise.resolve(err({ code: 'carrier.refused' }));
    return Promise.resolve(ok({ status, carrierStatus: entry.status }));
  }
}
