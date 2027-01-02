import type { Id, MarketContext, Money } from '@mondapac/shared-kernel';
import { err, money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import type { CarrierBookingRepository } from '../../src/modules/shipping/application/ports/carrier-booking.repository';
import type {
  CarrierBookingRequest,
  CarrierFailure,
  CarrierQuoteRequest,
  CarrierStop,
} from '../../src/modules/shipping/application/ports/carrier-gateway';
import type { CourierInvoiceLayoutRepository } from '../../src/modules/shipping/application/ports/courier-invoice-layout.repository';
import type { DeliveryQuoteRepository } from '../../src/modules/shipping/application/ports/delivery-quote.repository';
import type {
  ChargedBooking,
  DeliveryFallbackRecord,
  FleetFeeRecord,
  FleetLedgerRepository,
} from '../../src/modules/shipping/application/ports/fleet-ledger.repository';
import type { CourierInvoiceLayout } from '../../src/modules/shipping/domain/courier-invoice';
import {
  isFresh,
  matchesScope,
  type DeliveryQuote,
  type QuoteScope,
} from '../../src/modules/shipping/domain/delivery-quote';
import type { DeliverySettingsRepository } from '../../src/modules/shipping/application/ports/delivery-settings.repository';
import type { DeliveryMethod } from '../../src/modules/shipping/domain/delivery-methods';
import {
  DEFAULT_DELIVERY_SETTINGS,
  type DeliverySettings,
  type DeliverySettingsInput,
} from '../../src/modules/shipping/domain/delivery-settings';
import type { FleetRegistry } from '../../src/modules/shipping/application/ports/fleet-registry';
import type { FleetSelectionRepository } from '../../src/modules/shipping/application/ports/fleet-selection.repository';
import type { PickupDirectory } from '../../src/modules/shipping/application/ports/pickup-directory';
import type { CarrierGateway } from '../../src/modules/shipping/application/ports/carrier-gateway';
import type { CarrierMethod } from '../../src/modules/shipping/domain/booking-service';
import type { CarrierBooking } from '../../src/modules/shipping/domain/carrier-booking';
import type { BookedCharge, CarrierCharge } from '../../src/modules/shipping/domain/carrier-charge';
import type { CarrierProgressRecord } from '../../src/modules/shipping/domain/carrier-progress';
import type {
  FleetCapabilities,
  FleetCode,
  FleetDeliveryStatus,
} from '../../src/modules/shipping/domain/fleet';
import type {
  FleetSelectionModel,
  SelectionRule,
} from '../../src/modules/shipping/domain/fleet-selection';

// In-memory stand-ins of shipping's ports for the unit tests of the carrier flows, the router and
// the fleet-selection use cases. They keep the rules of the real repositories that matter to the
// flows (one booking per seller order, versioned saves, unique model names, one event per id).

export class MemoryBookings implements CarrierBookingRepository {
  readonly rows = new Map<string, CarrierBooking>();
  readonly events = new Set<string>();
  readonly attempts = new Map<string, FleetCode>();
  findBySellerOrder(m: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    return Promise.resolve(this.rows.get(`${m.marketId}|${sellerOrderId}`) ?? null);
  }
  /** Every `progressOfSellerOrders` call, with the ids asked. */
  readonly progressReads: (readonly string[])[] = [];
  progressOfSellerOrders(
    m: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<CarrierProgressRecord[]> {
    this.progressReads.push(sellerOrderIds);
    const out: CarrierProgressRecord[] = [];
    for (const id of sellerOrderIds) {
      const b = this.rows.get(`${m.marketId}|${id}`);
      if (b === undefined) continue;
      out.push({
        sellerOrderId: b.sellerOrderId,
        sellerId: b.sellerId,
        fleet: b.fleet,
        progress: b.progress,
        carrierStatus: b.carrierStatus,
        updatedAt: b.updatedAt,
        podRecordedAt: b.podRecordedAt,
        delay: b.delay,
      });
    }
    return Promise.resolve(out);
  }
  /** Bookings an admin replaced (rebook), kept as history. */
  readonly history: CarrierBooking[] = [];
  fleetsHeld(m: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    const live = this.rows.get(`${m.marketId}|${sellerOrderId}`);
    return Promise.resolve([
      ...new Set([
        ...this.history.filter((b) => b.sellerOrderId === sellerOrderId).map((b) => b.fleet),
        ...(live === undefined ? [] : [live.fleet]),
      ]),
    ]);
  }
  supersede(m: MarketContext, bookingId: Id<'CarrierBooking'>) {
    for (const [key, b] of this.rows) {
      if (key.startsWith(`${m.marketId}|`) && b.id === bookingId) {
        this.history.push(b);
        this.rows.delete(key);
        return Promise.resolve('superseded' as const);
      }
    }
    return Promise.resolve('stale' as const);
  }
  findByCarrierReference(m: MarketContext, fleet: FleetCode, carrierReference: string) {
    return Promise.resolve(
      [...this.rows.entries()].find(
        ([key, b]) =>
          key.startsWith(`${m.marketId}|`) &&
          b.fleet === fleet &&
          b.carrierReference === carrierReference,
      )?.[1] ?? null,
    );
  }
  findChargeable(m: MarketContext, fleet: FleetCode, carrierReference: string) {
    const live = [...this.rows.entries()].flatMap(([key, b]) =>
      key.startsWith(`${m.marketId}|`) ? [b] : [],
    );
    return Promise.resolve(
      [...live, ...this.history].find(
        (b) => b.fleet === fleet && b.carrierReference === carrierReference,
      ) ?? null,
    );
  }
  fleetBoardData() {
    return Promise.resolve({
      bookings: [...this.rows.values()].map((b) => ({
        fleet: b.fleet,
        progress: b.progress,
        createdAt: b.createdAt,
        updatedAt: b.updatedAt,
        polledAt: b.polledAt,
        deliveredAt: b.deliveredAt,
      })),
      feed: {
        lastWebhookAt: new Map<string, Temporal.Instant>(),
        lastPollAt: new Map<string, Temporal.Instant>(),
      },
    });
  }
  listOpen(m: MarketContext, fleet: FleetCode, limit: number) {
    const at = (b: CarrierBooking) => b.polledAt?.epochMilliseconds ?? -1;
    return Promise.resolve(
      [...this.rows.entries()]
        .filter(
          ([key, b]) =>
            key.startsWith(`${m.marketId}|`) &&
            b.fleet === fleet &&
            (b.progress === 'booked' || b.progress === 'picked-up'),
        )
        .map(([, b]) => b)
        .sort(
          (a, b) => at(a) - at(b) || a.createdAt.epochMilliseconds - b.createdAt.epochMilliseconds,
        )
        .slice(0, limit),
    );
  }
  markPolled(m: MarketContext, bookingId: Id<'CarrierBooking'>, at: Temporal.Instant) {
    for (const [key, b] of this.rows) {
      if (key.startsWith(`${m.marketId}|`) && b.id === bookingId) {
        this.rows.set(key, { ...b, polledAt: at });
      }
    }
    return Promise.resolve();
  }
  insert(m: MarketContext, booking: CarrierBooking) {
    const key = `${m.marketId}|${booking.sellerOrderId}`;
    if (this.rows.has(key)) return Promise.resolve('exists' as const);
    this.rows.set(key, booking);
    return Promise.resolve('inserted' as const);
  }
  save(m: MarketContext, booking: CarrierBooking, expectedVersion: number) {
    const key = `${m.marketId}|${booking.sellerOrderId}`;
    const current = this.rows.get(key);
    if (current?.version !== expectedVersion) return Promise.resolve('conflict' as const);
    // As the database: a save writes the business columns, not the poll's own `polledAt`.
    this.rows.set(key, { ...booking, polledAt: current.polledAt });
    return Promise.resolve('saved' as const);
  }
  findAttempt(m: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    return Promise.resolve(this.attempts.get(`${m.marketId}|${sellerOrderId}`) ?? null);
  }
  readonly attemptTimes = new Map<string, Temporal.Instant>();
  openAttempt(m: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    const key = `${m.marketId}|${sellerOrderId}`;
    const fleet = this.attempts.get(key);
    return Promise.resolve(
      fleet === undefined
        ? null
        : { fleet, at: this.attemptTimes.get(key) ?? Temporal.Instant.fromEpochMilliseconds(0) },
    );
  }
  async forgetAttempt(
    m: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    attempt: { readonly fleet: FleetCode; readonly at: Temporal.Instant },
  ) {
    const open = await this.openAttempt(m, sellerOrderId);
    if (open === null || open.fleet !== attempt.fleet || !open.at.equals(attempt.at)) return false;
    return this.attempts.delete(`${m.marketId}|${sellerOrderId}`);
  }
  markAttempt(
    m: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    fleet: FleetCode,
    at?: Temporal.Instant,
  ) {
    this.attempts.set(`${m.marketId}|${sellerOrderId}`, fleet);
    if (at !== undefined) this.attemptTimes.set(`${m.marketId}|${sellerOrderId}`, at);
    return Promise.resolve();
  }
  clearAttempt(m: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    this.attempts.delete(`${m.marketId}|${sellerOrderId}`);
    return Promise.resolve();
  }
  recordEvent(m: MarketContext, event: { readonly eventId: string; readonly carrier: string }) {
    const key = `${m.marketId}|${event.carrier}|${event.eventId}`;
    if (this.events.has(key)) return Promise.resolve('duplicate' as const);
    this.events.add(key);
    return Promise.resolve('recorded' as const);
  }
}

export class MemorySelection implements FleetSelectionRepository {
  readonly models = new Map<string, FleetSelectionModel & { marketId: string }>();
  readonly active = new Map<string, Id<'FleetSelectionModel'> | null>();
  readonly scores = new Map<string, number>();
  readonly versions = new Map<string, number>();
  selectionVersion(m: MarketContext) {
    return Promise.resolve(this.versions.get(m.marketId) ?? 0);
  }
  bumpSelectionVersion(m: MarketContext, expectedVersion: number) {
    const current = this.versions.get(m.marketId) ?? 0;
    if (current !== expectedVersion) return Promise.resolve('conflict' as const);
    this.versions.set(m.marketId, current + 1);
    return Promise.resolve('bumped' as const);
  }
  listModels(m: MarketContext) {
    return Promise.resolve([...this.models.values()].filter((x) => x.marketId === m.marketId));
  }
  findModel(m: MarketContext, id: Id<'FleetSelectionModel'>) {
    const model = this.models.get(id);
    return Promise.resolve(model?.marketId === m.marketId ? model : null);
  }
  private taken(m: MarketContext, name: string, except: string | null) {
    return [...this.models.values()].some(
      (x) =>
        x.marketId === m.marketId && x.id !== except && x.name.toLowerCase() === name.toLowerCase(),
    );
  }
  nameTaken(m: MarketContext, name: string) {
    return Promise.resolve(this.taken(m, name, null));
  }
  insertModel(m: MarketContext, model: FleetSelectionModel) {
    if (this.taken(m, model.name, null)) return Promise.resolve('name-taken' as const);
    this.models.set(model.id, { ...model, marketId: m.marketId });
    return Promise.resolve('inserted' as const);
  }
  saveModel(m: MarketContext, model: FleetSelectionModel, expectedVersion: number) {
    if (this.taken(m, model.name, model.id)) return Promise.resolve('name-taken' as const);
    if (this.models.get(model.id)?.version !== expectedVersion) {
      return Promise.resolve('conflict' as const);
    }
    this.models.set(model.id, { ...model, marketId: m.marketId });
    return Promise.resolve('saved' as const);
  }
  assignments(m: MarketContext) {
    const map = new Map<CarrierMethod, Id<'FleetSelectionModel'>>();
    for (const [key, id] of this.active) {
      const [market, method] = key.split('|') as [string, CarrierMethod];
      if (market === m.marketId && id !== null) map.set(method, id);
    }
    return Promise.resolve(map);
  }
  assign(m: MarketContext, method: CarrierMethod, modelId: Id<'FleetSelectionModel'> | null) {
    this.active.set(`${m.marketId}|${method}`, modelId);
    return Promise.resolve();
  }
  activeRule(m: MarketContext, method: CarrierMethod): Promise<SelectionRule | null> {
    const id = this.active.get(`${m.marketId}|${method}`) ?? null;
    return Promise.resolve(id === null ? null : (this.models.get(id)?.rule ?? null));
  }
  reliabilities(m: MarketContext) {
    const map = new Map<FleetCode, number>();
    for (const [key, score] of this.scores) {
      const [market, fleet] = key.split('|') as [string, FleetCode];
      if (market === m.marketId) map.set(fleet, score);
    }
    return Promise.resolve(map);
  }
  setReliability(m: MarketContext, fleet: FleetCode, score: number) {
    this.scores.set(`${m.marketId}|${fleet}`, score);
    return Promise.resolve();
  }
}

/** The delivery settings of each Market and the methods taken away from each seller, in memory. */
export class MemoryDeliverySettings implements DeliverySettingsRepository {
  readonly rows = new Map<string, DeliverySettings>();
  readonly sellers = new Map<string, readonly DeliveryMethod[]>();
  settings(m: MarketContext) {
    return Promise.resolve(this.rows.get(m.marketId) ?? DEFAULT_DELIVERY_SETTINGS);
  }
  saveSettings(m: MarketContext, input: DeliverySettingsInput, expectedVersion: number) {
    const current = this.rows.get(m.marketId)?.version ?? 0;
    if (current !== expectedVersion) return Promise.resolve('conflict' as const);
    const saved: DeliverySettings = { ...input, version: expectedVersion + 1 };
    this.rows.set(m.marketId, saved);
    return Promise.resolve(saved);
  }
  unsupportedOf(m: MarketContext, sellerIds: readonly Id<'Seller'>[]) {
    const map = new Map<Id<'Seller'>, readonly DeliveryMethod[]>();
    for (const id of sellerIds) {
      const row = this.sellers.get(`${m.marketId}|${id}`);
      if (row !== undefined) map.set(id, row);
    }
    return Promise.resolve(map);
  }
  setUnsupported(m: MarketContext, sellerId: Id<'Seller'>, methods: readonly DeliveryMethod[]) {
    this.sellers.set(`${m.marketId}|${sellerId}`, methods);
    return Promise.resolve();
  }
}

export class FakePickups implements PickupDirectory {
  answer: Result<CarrierStop, { readonly code: 'pickup.not-found' | 'pickup.unavailable' }> = err({
    code: 'pickup.not-found',
  });
  pickupOf() {
    return Promise.resolve(this.answer);
  }
  postcodes: Result<ReadonlyMap<Id<'Seller'>, string>, { readonly code: 'pickup.unavailable' }> =
    ok(new Map());
  postcodesOf() {
    return Promise.resolve(this.postcodes);
  }
  zones: Result<ReadonlyMap<Id<'Seller'>, string>, { readonly code: 'pickup.unavailable' }> = ok(
    new Map(),
  );
  zonesOf() {
    return Promise.resolve(this.zones);
  }
}

/** A registry over the given gateways. */
export class ListRegistry implements FleetRegistry {
  constructor(private gateways: readonly CarrierGateway[]) {}
  set(gateways: readonly CarrierGateway[]): void {
    this.gateways = gateways;
  }
  get(fleet: FleetCode) {
    return this.gateways.find((gateway) => gateway.fleet === fleet);
  }
  all() {
    return this.gateways;
  }
}

/** What a {@link ScriptedFleet} does on a call: answers, or an error code. */
type Answer<T> = Result<T, CarrierFailure>;

/**
 * A fleet whose capabilities, price, ETA and answers a test sets. It counts every call, so a test
 * can assert a fleet was (not) asked, and in which order.
 */
export class ScriptedFleet implements CarrierGateway {
  readonly calls: string[] = [];
  readonly quoted: CarrierQuoteRequest[] = [];
  readonly booked: CarrierBookingRequest[] = [];
  #declared: FleetCapabilities | null = null;
  /** As last declared: a fleet that is off still knows whether it dedupes. */
  #idempotent = false;
  price: Money | null = null;
  etaMinutes: number | null = null;
  quoteFailure: CarrierFailure | null = null;
  bookFailures: CarrierFailure[] = [];
  cancelAnswer: Answer<{ readonly carrierStatus: string }> = ok({ carrierStatus: 'CANCELLED' });

  constructor(
    readonly fleet: FleetCode,
    capabilities: FleetCapabilities | null,
  ) {
    this.declared = capabilities;
  }

  get declared(): FleetCapabilities | null {
    return this.#declared;
  }
  set declared(next: FleetCapabilities | null) {
    this.#declared = next;
    if (next !== null) this.#idempotent = next.idempotentBooking;
  }

  reachable(): boolean {
    return this.capabilities() !== null;
  }

  dedupes(): boolean {
    return this.#idempotent;
  }

  capabilities(): FleetCapabilities | null {
    return this.declared;
  }

  book(_market: MarketContext, request: CarrierBookingRequest) {
    this.calls.push('book');
    this.booked.push(request);
    const failure = this.bookFailures.shift();
    if (failure !== undefined) return Promise.resolve(err(failure));
    return Promise.resolve(
      ok({
        carrierReference: `${this.fleet}-${request.externalReference}`,
        carrierStatus: 'QUEUED',
        trackingUrl: null,
      }),
    );
  }

  quote(_market: MarketContext, request: CarrierQuoteRequest) {
    this.calls.push('quote');
    this.quoted.push(request);
    if (this.quoteFailure !== null) return Promise.resolve(err(this.quoteFailure));
    if (this.price === null) return Promise.resolve(err({ code: 'carrier.unavailable' } as const));
    return Promise.resolve(ok({ price: this.price, etaMinutes: this.etaMinutes, expiresAt: null }));
  }

  cancel() {
    this.calls.push('cancel');
    return Promise.resolve(this.cancelAnswer);
  }

  readyAnswer: Result<'recorded', CarrierFailure> = ok('recorded' as const);
  ready() {
    this.calls.push('ready');
    return Promise.resolve(this.readyAnswer);
  }

  statusAnswer: Result<
    { readonly status: FleetDeliveryStatus; readonly carrierStatus: string },
    CarrierFailure
  > = err({ code: 'carrier.unavailable' });
  status() {
    this.calls.push('status');
    return Promise.resolve(this.statusAnswer);
  }
}

/** The delivery quotes of a test, in memory: the same lookups as the real repository. */
export class MemoryDeliveryQuotes implements DeliveryQuoteRepository {
  readonly rows = new Map<string, DeliveryQuote>();
  insert(m: MarketContext, quote: DeliveryQuote) {
    this.rows.set(`${m.marketId}|${quote.id}`, quote);
    return Promise.resolve();
  }
  findById(m: MarketContext, id: Id<'DeliveryQuote'>) {
    return Promise.resolve(this.rows.get(`${m.marketId}|${id}`) ?? null);
  }
  dropoffPostcodesOf(m: MarketContext, ids: readonly Id<'DeliveryQuote'>[]) {
    const found = new Map<Id<'DeliveryQuote'>, string>();
    for (const id of ids) {
      const quote = this.rows.get(`${m.marketId}|${id}`);
      if (quote !== undefined) found.set(id, quote.dropoffPostcode);
    }
    return Promise.resolve(found);
  }
  findFresh(m: MarketContext, scope: QuoteScope, now: Temporal.Instant) {
    const found = [...this.rows.entries()]
      .filter(([key, quote]) => key.startsWith(`${m.marketId}|`) && matchesScope(quote, scope))
      .map(([, quote]) => quote)
      .filter((quote) => isFresh(quote, now))
      .sort((a, b) => Temporal.Instant.compare(b.quotedAt, a.quotedAt));
    return Promise.resolve(found[0] ?? null);
  }
  deleteExpired(m: MarketContext, accountId: Id<'Account'>, before: Temporal.Instant) {
    for (const [key, quote] of [...this.rows]) {
      if (
        key.startsWith(`${m.marketId}|`) &&
        quote.accountId === accountId &&
        Temporal.Instant.compare(quote.validUntil, before) < 0
      ) {
        this.rows.delete(key);
      }
    }
    return Promise.resolve();
  }
}

/** The fleet-fee ledger and the fallback records of a test, in memory. */
export class MemoryFleetLedger implements FleetLedgerRepository {
  readonly fees: FleetFeeRecord[] = [];
  readonly fallbacks = new Map<string, DeliveryFallbackRecord>();
  recordFee(m: MarketContext, fee: FleetFeeRecord) {
    const duplicate = this.fees.some(
      (row) => row.fleet === fee.fleet && row.externalRef === fee.externalRef,
    );
    if (duplicate) return Promise.resolve('duplicate' as const);
    this.fees.push(fee);
    void m;
    return Promise.resolve('recorded' as const);
  }
  recordFallback(m: MarketContext, fallback: DeliveryFallbackRecord) {
    const key = `${m.marketId}|${fallback.sellerOrderId}`;
    if (this.fallbacks.has(key)) return Promise.resolve('exists' as const);
    this.fallbacks.set(key, fallback);
    return Promise.resolve('recorded' as const);
  }
  replaceFallback(m: MarketContext, fallback: DeliveryFallbackRecord) {
    this.fallbacks.set(`${m.marketId}|${fallback.sellerOrderId}`, fallback);
    return Promise.resolve();
  }
  findFallback(m: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    return Promise.resolve(this.fallbacks.get(`${m.marketId}|${sellerOrderId}`) ?? null);
  }
  costsOf(m: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    const fallbacks = new Map<Id<'SellerOrder'>, DeliveryFallbackRecord>();
    const fees = new Map<Id<'SellerOrder'>, Money>();
    const feesByReason = new Map(
      sellerOrderIds.map((id) => [id, this.fees.filter((fee) => fee.sellerOrderId === id)]),
    );
    for (const id of sellerOrderIds) {
      const fallback = this.fallbacks.get(`${m.marketId}|${id}`);
      if (fallback !== undefined) fallbacks.set(id, fallback);
      const mine = this.fees.filter((fee) => fee.sellerOrderId === id);
      const first = mine[0];
      if (first !== undefined) {
        const total = mine.reduce((sum, fee) => sum + fee.amount.amount, 0n);
        fees.set(id, money(total, first.amount.currency));
      }
    }
    return Promise.resolve({ fallbacks, fees, feesByReason });
  }
  /** Each stored charge with its Market; `superseded` is set by a test that replaces a booking. */
  readonly charges: (Omit<BookedCharge, 'superseded'> & {
    marketId: string;
    sellerOrderId: Id<'SellerOrder'>;
    superseded: boolean;
  })[] = [];
  readonly overCap = new Set<string>();
  readonly readUntil = new Map<string, Temporal.Instant>();
  recordCharge(m: MarketContext, booking: ChargedBooking, charge: CarrierCharge) {
    const { marketId } = m;
    const { fleet, sellerOrderId, id: bookingId } = booking;
    if (
      this.charges.some(
        (row) =>
          row.marketId === marketId &&
          row.fleet === fleet &&
          row.externalRef === charge.externalRef,
      )
    ) {
      return Promise.resolve('duplicate' as const);
    }
    this.charges.push({
      ...charge,
      marketId,
      fleet,
      sellerOrderId,
      bookingId,
      superseded: false,
    });
    return Promise.resolve('recorded' as const);
  }
  chargesOf(m: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    const mine = this.charges
      .filter((row) => row.marketId === m.marketId)
      .sort((a, b) => a.recordedAt.epochMilliseconds - b.recordedAt.epochMilliseconds);
    return Promise.resolve(
      new Map(
        sellerOrderIds.map((id) => [id, mine.filter((row) => row.sellerOrderId === id)] as const),
      ),
    );
  }
  markChargesOverCap(m: MarketContext, bookingId: Id<'CarrierBooking'>) {
    const key = `${m.marketId}|${bookingId}`;
    if (this.overCap.has(key)) return Promise.resolve(false);
    this.overCap.add(key);
    return Promise.resolve(true);
  }
  heldCharges(m: MarketContext, fleet: FleetCode, externalRefs: readonly string[]) {
    const held = this.charges.filter(
      (row) =>
        row.marketId === m.marketId &&
        row.fleet === fleet &&
        externalRefs.includes(row.externalRef),
    );
    return Promise.resolve(new Set(held.map((row) => row.externalRef)));
  }
  chargesReadUntil(m: MarketContext, fleet: FleetCode) {
    return Promise.resolve(this.readUntil.get(`${m.marketId}|${fleet}`) ?? null);
  }
  moveChargesReadUntil(m: MarketContext, fleet: FleetCode, until: Temporal.Instant) {
    const key = `${m.marketId}|${fleet}`;
    const before = this.readUntil.get(key);
    if (before === undefined || Temporal.Instant.compare(before, until) < 0) {
      this.readUntil.set(key, until);
    }
    return Promise.resolve();
  }
  feesTotalOf(_m: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    const mine = this.fees.filter((fee) => fee.sellerOrderId === sellerOrderId);
    const first = mine[0];
    if (first === undefined) return Promise.resolve(null);
    const total = mine.reduce((sum, fee) => sum + fee.amount.amount, 0n);
    return Promise.resolve(money(total, first.amount.currency));
  }
}

/** The remembered layouts of invoice files, in memory: one per Market, fleet and header row. */
export class MemoryInvoiceLayouts implements CourierInvoiceLayoutRepository {
  readonly rows = new Map<string, CourierInvoiceLayout>();
  ofFleet(m: MarketContext, fleet: FleetCode) {
    return Promise.resolve(
      [...this.rows.entries()]
        .filter(([key]) => key.startsWith(`${m.marketId}|${fleet}|`))
        .map(([, layout]) => layout)
        .sort((a, b) => b.updatedAt.epochMilliseconds - a.updatedAt.epochMilliseconds),
    );
  }
  save(m: MarketContext, layout: CourierInvoiceLayout) {
    this.rows.set(`${m.marketId}|${layout.fleet}|${layout.fingerprint}`, layout);
    return Promise.resolve();
  }
}
