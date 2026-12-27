import { encodeAuditFields, encodePayload, Temporal } from '@mondapac/shared-kernel';
import type {
  AuditEntry,
  CallContext,
  Id,
  MarketContext,
  PendingEvent,
  Result,
} from '@mondapac/shared-kernel';
import { isSpecialPriced, specialEnd } from '../../src/modules/pricing/domain/special-price';
import type { AuditWriter } from '../../src/platform/audit/audit-writer';
import type { OutboxWriter } from '../../src/platform/events/outbox-writer';
import type { UnitOfWork, UnitOfWorkOptions } from '../../src/platform/unit-of-work/unit-of-work';
import { StaleAggregateError } from '../../src/platform/unit-of-work/errors';
import type {
  OfferSellUnitsSource,
  PricedOfferView,
} from '../../src/modules/pricing/application/ports/offer-sell-units';
import type {
  AddPriceSeriesOutcome,
  DueSpecialBoundary,
  PendingHoldCursor,
  PendingHoldView,
  PriceSeriesKey,
  PriceSeriesRepository,
} from '../../src/modules/pricing/application/ports/price-series.repository';
import type {
  RetiredOfferTombstone,
  RetiredVariantTombstone,
  RetirementTombstoneRepository,
} from '../../src/modules/pricing/application/ports/retirement-tombstone.repository';
import type { WriteRateCounterRepository } from '../../src/modules/pricing/application/ports/write-rate-counter.repository';
import {
  writeWindowRestartBefore,
  type WriteRateLimit,
  type WriteRateReservation,
} from '../../src/modules/pricing/domain/write-rate-limits';
import type {
  RefusalAdmission,
  WriteRefusalThrottleRepository,
} from '../../src/modules/pricing/application/ports/write-refusal-throttle.repository';
import { assertSerializableUnit } from '../../src/modules/pricing/application/serializable-unit';
import { PRICING_AUDIT_ACTIONS } from '../../src/modules/pricing/domain/audit';
import { PRICING_EVENTS } from '../../src/modules/pricing/domain/events';
import {
  compareHolds,
  holdMatches,
  type HoldListFilter,
  type HoldSort,
  type HoldViewCounts,
} from '../../src/modules/pricing/domain/hold-list';
import { effectiveRegular, PriceSeries } from '../../src/modules/pricing/domain/price-series';
import type {
  FirstPriceCheck,
  FirstPriceCheckStore,
  PendingRecheck,
  PostReviewFlag,
  Recheck,
  ReferenceBusinesses,
  ReferenceSettings,
  ReferenceSettingsSource,
  VariantKey,
  VariantPriceReader,
  VariantRegularPrice,
} from '../../src/modules/pricing/application/ports/first-price-reference';
import type { FirstPriceReferencePorts } from '../../src/modules/pricing/application/reference/variant-reference';
import type { SpecialPriceRecord } from '../../src/modules/pricing/domain/special-price';
import type {
  PriceSeriesState,
  RegularPriceRecord,
} from '../../src/modules/pricing/domain/price-series';
import { fakeRunOnce } from './fake-run-once';

// In-memory stand-ins for pricing's application tests (no database). PostgreSQL behaviour
// (isolation, rollback, locks) is covered by test/db/pricing-*.db-spec.ts. The fakes keep what
// the use case relies on: optimistic versions, the tombstone check and the serializable guard of
// `add`, the refusal counters' semantics, and the catalogue shape of every audit row and event.

const NO_KEYS = { isKnownPermissionKey: () => false };

/** Every unit the use case opened, with its options; units that end in err roll back nothing. */
export class FakeUnitOfWork implements UnitOfWork {
  readonly units: { readonly market: string; readonly options: UnitOfWorkOptions }[] = [];
  /** Units open now (a unit inside a unit counts twice). */
  open = 0;
  async run<T, E>(
    market: MarketContext,
    work: () => Promise<Result<T, E>>,
    options: UnitOfWorkOptions = {},
  ): Promise<Result<T, E>> {
    this.units.push({ market: market.marketId, options });
    this.open += 1;
    try {
      return await work();
    } finally {
      this.open -= 1;
    }
  }
  /** The inbox: `(Market, event, subscriber)` of every event handled. */
  readonly handled = new Set<string>();
  readonly onceUnits: { readonly market: string; readonly options: UnitOfWorkOptions }[] = [];
  runOnce: UnitOfWork['runOnce'] = (market, delivery, work, options = {}) => {
    this.onceUnits.push({ market: market.marketId, options });
    return fakeRunOnce(this.handled)(market, delivery, work);
  };
}

/** The tombstone tables, shared with the series fake that reads them on `add`. */
export class InMemoryTombstones implements RetirementTombstoneRepository {
  constructor(private readonly series: InMemoryPriceSeries) {}
  readonly offers: { market: string; offerId: string; causeEventId: string }[] = [];
  readonly variants: {
    market: string;
    productId: string;
    variantId: string;
    causeEventId: string;
  }[] = [];

  recordRetiredOffer(market: MarketContext, tombstone: RetiredOfferTombstone): Promise<boolean> {
    const key = `${market.marketId}|${tombstone.offerId}`;
    if (this.series.retiredOffers.has(key)) return Promise.resolve(false);
    this.series.retiredOffers.add(key);
    this.offers.push({
      market: market.marketId,
      offerId: tombstone.offerId,
      causeEventId: tombstone.causeEventId,
    });
    return Promise.resolve(true);
  }

  recordRetiredVariant(
    market: MarketContext,
    tombstone: RetiredVariantTombstone,
  ): Promise<boolean> {
    const key = `${market.marketId}|${tombstone.productId}|${tombstone.variantId}`;
    if (this.series.retiredVariants.has(key)) return Promise.resolve(false);
    this.series.retiredVariants.add(key);
    this.variants.push({
      market: market.marketId,
      productId: tombstone.productId,
      variantId: tombstone.variantId,
      causeEventId: tombstone.causeEventId,
    });
    return Promise.resolve(true);
  }
}

function holdViews(state: PriceSeriesState): PendingHoldView[] {
  return [
    ...state.regular.flatMap((r) => holdView(state, r)),
    ...state.specials.flatMap((r) => specialHoldView(state, r)),
  ];
}

function specialHoldView(state: PriceSeriesState, record: SpecialPriceRecord): PendingHoldView[] {
  if (record.status !== 'PENDING_REVIEW') return [];
  // The reference is the larger of the regular price and the jump anchor, as in the repository.
  const reference =
    record.anchor.amount.amount > record.regular.amount.amount ? record.anchor : record.regular;
  return [
    {
      kind: 'special',
      recordId: record.id,
      seriesId: state.id,
      offerId: state.offerId,
      variantId: state.variantId,
      sellerId: state.sellerId,
      amount: record.amount,
      basis: 'jump',
      anchorRecordId: reference.recordId,
      anchorAmount: reference.amount,
      direction: 'down',
      submittedAt: record.submittedAt,
      window: { startsAt: record.startsAt, endsAt: record.endsAt },
    },
  ];
}

function holdView(state: PriceSeriesState, record: RegularPriceRecord): PendingHoldView[] {
  const measured = record.anchor?.amount ?? record.reference?.amount ?? null;
  if (record.status !== 'PENDING_REVIEW' || measured === null || record.heldDirection === null) {
    return [];
  }
  return [
    {
      kind: 'regular',
      recordId: record.id,
      seriesId: state.id,
      offerId: state.offerId,
      variantId: state.variantId,
      sellerId: state.sellerId,
      amount: record.amount,
      basis: record.anchor === null ? 'reference' : 'jump',
      anchorRecordId: record.anchor?.recordId ?? null,
      anchorAmount: measured,
      direction: record.heldDirection,
      submittedAt: record.submittedAt,
      window: null,
    },
  ];
}

const keyOf = (market: MarketContext, key: PriceSeriesKey) =>
  `${market.marketId}|${key.offerId}|${key.variantId}`;

export class InMemoryPriceSeries implements PriceSeriesRepository {
  readonly rows = new Map<string, PriceSeriesState>();
  readonly retiredOffers = new Set<string>();
  readonly retiredVariants = new Set<string>();
  saves = 0;

  retireOffer(market: MarketContext, offerId: Id<'Offer'>): void {
    this.retiredOffers.add(`${market.marketId}|${offerId}`);
  }

  retireVariant(market: MarketContext, productId: Id<'Product'>, variantId: Id<'Variant'>): void {
    this.retiredVariants.add(`${market.marketId}|${productId}|${variantId}`);
  }

  stored(market: MarketContext, key: PriceSeriesKey): PriceSeriesState | null {
    return this.rows.get(keyOf(market, key)) ?? null;
  }

  findByKey(market: MarketContext, key: PriceSeriesKey): Promise<PriceSeries | null> {
    const state = this.rows.get(keyOf(market, key));
    return Promise.resolve(state === undefined ? null : PriceSeries.restore(state));
  }

  findByKeys(market: MarketContext, keys: readonly PriceSeriesKey[]) {
    return Promise.resolve(
      keys.flatMap((key) => {
        const state = this.rows.get(keyOf(market, key));
        return state === undefined ? [] : [PriceSeries.restore(state)];
      }),
    );
  }

  findInForceSince(
    market: MarketContext,
    keys: readonly PriceSeriesKey[],
    since: Temporal.Instant,
    max: number | null,
  ) {
    const past = (at: Temporal.Instant | null) =>
      at === null || Temporal.Instant.compare(at, since) > 0;
    return Promise.resolve(
      keys.flatMap((key) => {
        const state = this.rows.get(keyOf(market, key));
        if (state === undefined) return [];
        const regular = state.regular.filter(
          (record) =>
            (record.status === 'ACCEPTED' || record.status === 'APPROVED') &&
            past(record.effectiveTo),
        );
        const specials = state.specials.filter(
          (record) => isSpecialPriced(record) && past(specialEnd(record)),
        );
        const tooMany = max !== null && Math.max(regular.length, specials.length) > max;
        return tooMany ? [] : [{ ...state, regular, specials }];
      }),
    );
  }

  findByOffer(market: MarketContext, offerId: Id<'Offer'>): Promise<readonly PriceSeries[]> {
    return Promise.resolve(
      this.inMarket(market)
        .filter((state) => state.offerId === offerId)
        .map((state) => PriceSeries.restore(state)),
    );
  }

  findByOffers(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<readonly PriceSeries[]> {
    return Promise.resolve(
      this.inMarket(market)
        .filter((state) => state.sellerId === sellerId && offerIds.includes(state.offerId))
        .map((state) => PriceSeries.restore(state)),
    );
  }

  findByProductVariant(
    market: MarketContext,
    productId: Id<'Product'>,
    variantId: Id<'Variant'>,
  ): Promise<readonly PriceSeries[]> {
    return Promise.resolve(
      this.inMarket(market)
        .filter((state) => state.productId === productId && state.variantId === variantId)
        .map((state) => PriceSeries.restore(state)),
    );
  }

  findByRecordId(
    market: MarketContext,
    recordId: Id<'RegularPriceRecord'> | Id<'SpecialPriceRecord'>,
  ): Promise<PriceSeries | null> {
    const state = this.inMarket(market).find(
      (s) => s.regular.some((r) => r.id === recordId) || s.specials.some((r) => r.id === recordId),
    );
    return Promise.resolve(state === undefined ? null : PriceSeries.restore(state));
  }

  listPendingHolds(
    market: MarketContext,
    after: PendingHoldCursor | null,
    limit: number,
  ): Promise<readonly PendingHoldView[]> {
    const views = this.inMarket(market)
      .flatMap((state) => holdViews(state))
      .sort(
        (a, b) =>
          a.submittedAt.epochMilliseconds - b.submittedAt.epochMilliseconds ||
          (a.recordId < b.recordId ? -1 : 1),
      )
      .filter(
        (view) =>
          after === null ||
          view.submittedAt.epochMilliseconds > after.submittedAt.epochMilliseconds ||
          (view.submittedAt.epochMilliseconds === after.submittedAt.epochMilliseconds &&
            view.recordId > after.id),
      );
    return Promise.resolve(views.slice(0, limit));
  }

  countPendingHolds(market: MarketContext): Promise<number> {
    return Promise.resolve(this.inMarket(market).flatMap((state) => holdViews(state)).length);
  }

  queryPendingHolds(
    market: MarketContext,
    filter: HoldListFilter,
    sort: HoldSort,
    offset: number,
    limit: number,
  ): Promise<readonly PendingHoldView[]> {
    const effective: HoldSort = sort;
    const views = this.inMarket(market)
      .flatMap((state) => holdViews(state))
      .filter((view) => holdMatches(view, filter))
      .sort((a, b) => compareHolds(a, b, effective));
    return Promise.resolve(views.slice(offset, offset + limit));
  }

  countPendingHoldsWhere(market: MarketContext, filter: HoldListFilter): Promise<number> {
    return Promise.resolve(
      this.inMarket(market)
        .flatMap((state) => holdViews(state))
        .filter((view) => holdMatches(view, filter)).length,
    );
  }

  pendingHoldViewCounts(market: MarketContext): Promise<HoldViewCounts> {
    const views = this.inMarket(market).flatMap((state) => holdViews(state));
    const count = (test: (v: PendingHoldView) => boolean) => views.filter(test).length;
    return Promise.resolve({
      all: views.length,
      regular: count((v) => v.kind === 'regular'),
      special: count((v) => v.kind === 'special'),
      up: count((v) => v.direction === 'up'),
      down: count((v) => v.direction === 'down'),
    });
  }

  findPendingHoldsByIds(
    market: MarketContext,
    recordIds: readonly (Id<'RegularPriceRecord'> | Id<'SpecialPriceRecord'>)[],
  ): Promise<readonly PendingHoldView[]> {
    const wanted = new Set<string>(recordIds);
    return Promise.resolve(
      this.inMarket(market)
        .flatMap((state) => holdViews(state))
        .filter((view) => wanted.has(view.recordId)),
    );
  }

  findPendingHold(
    market: MarketContext,
    recordId: Id<'RegularPriceRecord'> | Id<'SpecialPriceRecord'>,
  ): Promise<PendingHoldView | null> {
    const view = this.inMarket(market)
      .flatMap((state) => holdViews(state))
      .find((v) => v.recordId === recordId);
    return Promise.resolve(view ?? null);
  }

  private inMarket(market: MarketContext): PriceSeriesState[] {
    return [...this.rows.entries()]
      .filter(([key]) => key.startsWith(`${market.marketId}|`))
      .map(([, state]) => state);
  }

  /** The boundary markers: `(Market, record, boundary)`. */
  readonly boundaryMarkers = new Map<string, Temporal.Instant>();

  listDueSpecialBoundaries(
    market: MarketContext,
    now: Temporal.Instant,
    horizonMs: number,
    limit: number,
  ): Promise<readonly DueSpecialBoundary[]> {
    const from = now.epochMilliseconds - horizonMs;
    const within = (at: Temporal.Instant): boolean =>
      at.epochMilliseconds > from && at.epochMilliseconds <= now.epochMilliseconds;
    const due: DueSpecialBoundary[] = [];
    for (const state of this.inMarket(market)) {
      for (const record of state.specials) {
        const startStatus = ['ACCEPTED', 'APPROVED', 'WITHDRAWN'].includes(record.status);
        if (
          startStatus &&
          record.effectiveFrom !== null &&
          within(record.effectiveFrom) &&
          !this.boundaryMarkers.has(`${market.marketId}|${record.id}|start`)
        ) {
          due.push({ recordId: record.id, boundary: 'start', at: record.effectiveFrom });
        }
        if (
          (record.status === 'ACCEPTED' || record.status === 'APPROVED') &&
          within(record.endsAt) &&
          !this.boundaryMarkers.has(`${market.marketId}|${record.id}|end`)
        ) {
          due.push({ recordId: record.id, boundary: 'end', at: record.endsAt });
        }
      }
    }
    due.sort((a, b) => a.at.epochMilliseconds - b.at.epochMilliseconds);
    return Promise.resolve(due.slice(0, limit));
  }

  markSpecialBoundary(
    market: MarketContext,
    recordId: Id<'SpecialPriceRecord'>,
    boundary: 'start' | 'end',
    now: Temporal.Instant,
  ): Promise<boolean> {
    const key = `${market.marketId}|${recordId}|${boundary}`;
    if (this.boundaryMarkers.has(key)) return Promise.resolve(false);
    this.boundaryMarkers.set(key, now);
    return Promise.resolve(true);
  }

  add(market: MarketContext, series: PriceSeries): Promise<AddPriceSeriesOutcome> {
    assertSerializableUnit('PriceSeriesRepository.add');
    const { state } = series;
    if (
      this.retiredOffers.has(`${market.marketId}|${state.offerId}`) ||
      this.retiredVariants.has(`${market.marketId}|${state.productId}|${state.variantId}`)
    ) {
      return Promise.resolve('key-retired');
    }
    const key = keyOf(market, state);
    if (this.rows.has(key)) throw new StaleAggregateError('price-series', state.id);
    this.rows.set(key, state);
    series.markStored();
    return Promise.resolve('added');
  }

  save(market: MarketContext, series: PriceSeries): Promise<void> {
    const key = keyOf(market, series.state);
    const current = this.rows.get(key);
    if (current === undefined || current.version !== series.persistedVersion) {
      throw new StaleAggregateError('price-series', series.state.id);
    }
    this.saves += 1;
    this.rows.set(key, series.state);
    series.markStored();
    return Promise.resolve();
  }
}

/** The semantics of pricing-data 3.8 and `admitRefusal` (actor first, then the pair, refund). */
export class InMemoryRefusalThrottles implements WriteRefusalThrottleRepository {
  readonly actors = new Map<string, { start: number; recorded: number; suppressed: number }>();
  readonly pairs = new Map<string, number>();
  /** The order rows were touched in, for the lock-order test. */
  readonly touched: string[] = [];

  admitRefusal(
    market: MarketContext,
    actor: Id<'Account'>,
    offer: Id<'Offer'>,
    now: Temporal.Instant,
    windowMs: number,
    cap: number,
  ): Promise<RefusalAdmission> {
    const at = now.epochMilliseconds;
    const actorKey = `${market.marketId}|${actor}`;
    this.touched.push('actor');
    const row = this.actors.get(actorKey);
    if (row === undefined || row.start <= at - windowMs) {
      this.actors.set(actorKey, { start: at, recorded: 1, suppressed: 0 });
    } else if (row.recorded < cap) {
      row.recorded += 1;
    } else if (row.suppressed === 0) {
      row.suppressed = 1;
      return Promise.resolve({
        kind: 'summarise',
        windowStartedAt: Temporal.Instant.fromEpochMilliseconds(row.start),
      });
    } else {
      row.suppressed += 1;
      return Promise.resolve({ kind: 'none' });
    }
    this.touched.push('offer');
    const pairKey = `${actorKey}|${offer}`;
    const started = this.pairs.get(pairKey);
    if (started === undefined || started <= at - windowMs) {
      this.pairs.set(pairKey, at);
      return Promise.resolve({ kind: 'record' });
    }
    this.actors.get(actorKey)!.recorded -= 1;
    return Promise.resolve({ kind: 'none' });
  }

  purgeActorWindowsStartedBefore(market: MarketContext, before: Temporal.Instant): Promise<number> {
    this.touched.push('purge-actor');
    return Promise.resolve(this.purge(this.actors, market, before, (row) => row.start));
  }

  purgeOfferWindowsStartedBefore(market: MarketContext, before: Temporal.Instant): Promise<number> {
    this.touched.push('purge-offer');
    return Promise.resolve(this.purge(this.pairs, market, before, (start) => start));
  }

  private purge<V>(
    map: Map<string, V>,
    market: MarketContext,
    before: Temporal.Instant,
    startOf: (value: V) => number,
  ): number {
    let count = 0;
    for (const [key, value] of map) {
      if (key.startsWith(`${market.marketId}|`) && startOf(value) < before.epochMilliseconds) {
        map.delete(key);
        count += 1;
      }
    }
    return count;
  }
}

/** The semantics of `pricing.write_rate_counters`: fixed windows per (Market, account, kind). */
export class InMemoryWriteRateCounters implements WriteRateCounterRepository {
  readonly rows = new Map<string, { start: number; count: number }>();

  reserve(
    market: MarketContext,
    accountId: Id<'Account'>,
    limits: readonly WriteRateLimit[],
    now: Temporal.Instant,
    weight = 1,
  ): Promise<readonly WriteRateReservation[]> {
    if (!Number.isSafeInteger(weight) || weight < 1) {
      throw new TypeError('reserve: the weight is a positive integer');
    }
    return Promise.resolve(
      limits.map((limit) => {
        const key = `${market.marketId}|${limit.kind}|${accountId}`;
        const row = this.rows.get(key);
        if (
          row === undefined ||
          row.start <= writeWindowRestartBefore(limit, now).epochMilliseconds
        ) {
          this.rows.set(key, { start: now.epochMilliseconds, count: weight });
        } else {
          row.count += weight;
        }
        const written = this.rows.get(key)!;
        return {
          kind: limit.kind,
          count: written.count,
          windowStartedAt: Temporal.Instant.fromEpochMilliseconds(written.start),
        };
      }),
    );
  }

  purgeStartedBefore(market: MarketContext, startedBefore: Temporal.Instant): Promise<number> {
    let count = 0;
    for (const [key, row] of this.rows) {
      if (key.startsWith(`${market.marketId}|`) && row.start < startedBefore.epochMilliseconds) {
        this.rows.delete(key);
        count += 1;
      }
    }
    return Promise.resolve(count);
  }
}

/** Collects audit rows, each checked against its catalogue definition as the writer does (W4). */
export class RecordingAuditWriter implements AuditWriter {
  readonly rows: (AuditEntry & { readonly actorKind: string; readonly market: string })[] = [];
  record(context: CallContext, entry: AuditEntry): Promise<void> {
    const definition = PRICING_AUDIT_ACTIONS.find((d) => d.action === entry.action);
    if (definition === undefined) throw new Error(`audit: unknown action ${entry.action}`);
    if (!definition.actors.includes(context.actor.kind))
      throw new Error('audit: actor not allowed');
    if (definition.targetType !== entry.targetType) throw new Error('audit: target type');
    if (definition.after !== null) {
      const checked = encodeAuditFields(definition.after, entry.after, NO_KEYS);
      if (!checked.ok) throw new Error(`audit: ${JSON.stringify(checked.error)}`);
    }
    this.rows.push({ ...entry, actorKind: context.actor.kind, market: context.market.marketId });
    return Promise.resolve();
  }
}

/** Collects events, each checked against its catalogue definition as the outbox writer does. */
export class RecordingOutbox implements OutboxWriter {
  readonly events: PendingEvent[] = [];
  append(_context: CallContext, events: readonly PendingEvent[]): Promise<void> {
    for (const event of events) {
      const definition = PRICING_EVENTS.find((d) => d.type === event.type);
      if (definition === undefined) throw new Error(`outbox: unknown type ${event.type}`);
      const checked = encodePayload(definition.fields, event.payload, NO_KEYS);
      if (!checked.ok) throw new Error(`outbox: ${JSON.stringify(checked.error)}`);
      this.events.push(event);
    }
    return Promise.resolve();
  }
}

/** catalog's `offerSellUnits` as a map the test fills; `fail` makes it throw. */
export class FakeOfferSellUnits implements OfferSellUnitsSource {
  readonly offers = new Map<string, PricedOfferView>();
  readonly calls: (readonly string[])[] = [];
  fail: Error | null = null;

  put(
    market: MarketContext,
    offerId: Id<'Offer'>,
    view: Omit<PricedOfferView, 'priceableVariantIds' | 'liveVariantIds' | 'neverPublished'> & {
      readonly priceableVariantIds: readonly Id<'Variant'>[];
      /** The Variants on sale now (R4 reference); none when absent. */
      readonly liveVariantIds?: readonly Id<'Variant'>[];
      /** A draft product nobody has seen; false when absent. */
      readonly neverPublished?: boolean;
    },
  ): void {
    this.offers.set(`${market.marketId}|${offerId}`, {
      ...view,
      priceableVariantIds: new Set(view.priceableVariantIds),
      liveVariantIds: new Set(view.liveVariantIds ?? []),
      neverPublished: view.neverPublished ?? false,
    });
  }

  sellUnitsOf(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<ReadonlyMap<Id<'Offer'>, PricedOfferView>> {
    this.calls.push([...offerIds]);
    if (this.fail !== null) return Promise.reject(this.fail);
    const found = new Map<Id<'Offer'>, PricedOfferView>();
    for (const id of offerIds) {
      const view = this.offers.get(`${context.market.marketId}|${id}`);
      if (view !== undefined) found.set(id, view);
    }
    return Promise.resolve(found);
  }
}

/**
 * The R4 ports in memory (ADR-0051): prices read from the series fake, a set of eligible sellers,
 * the Market's two settings, and the stored checks.
 */
export class InMemoryFirstPriceReference
  implements VariantPriceReader, FirstPriceCheckStore, ReferenceBusinesses, ReferenceSettingsSource
{
  readonly checks: (FirstPriceCheck & { market: string; recheck: Recheck | null })[] = [];
  readonly eligible = new Set<string>();
  current: ReferenceSettings = { referenceSellers: 3, priceBandPercent: 50 };
  settingsFail: Error | null = null;
  businessesFail: Error | null = null;
  readonly eligibilityCalls: (readonly string[])[] = [];

  constructor(private readonly series: InMemoryPriceSeries) {}

  get ports(): FirstPriceReferencePorts {
    return { prices: this, checks: this, businesses: this, settings: this };
  }

  settings(): Promise<ReferenceSettings> {
    if (this.settingsFail !== null) return Promise.reject(this.settingsFail);
    return Promise.resolve(this.current);
  }

  eligibleSellers(
    _context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlySet<Id<'Seller'>>> {
    this.eligibilityCalls.push([...sellerIds]);
    if (this.businessesFail !== null) return Promise.reject(this.businessesFail);
    return Promise.resolve(new Set(sellerIds.filter((id) => this.eligible.has(id))));
  }

  regularPricesInForce(
    market: MarketContext,
    key: VariantKey,
    now: Temporal.Instant,
  ): Promise<readonly VariantRegularPrice[]> {
    const prices: VariantRegularPrice[] = [];
    for (const state of this.series.rows.values()) {
      if (state.marketId !== market.marketId || state.retiredAt !== null) continue;
      if (state.productId !== key.productId || state.variantId !== key.variantId) continue;
      const record = effectiveRegular(state, now);
      if (record === null) continue;
      prices.push({
        seriesId: state.id,
        offerId: state.offerId,
        sellerId: state.sellerId,
        amountMinor: record.amount.amount,
      });
    }
    return Promise.resolve(prices.sort((a, b) => a.seriesId.localeCompare(b.seriesId)));
  }

  record(market: MarketContext, check: FirstPriceCheck): Promise<void> {
    if (this.checks.some((c) => c.recordId === check.recordId)) {
      return Promise.reject(new Error('first_price_checks: duplicate record id'));
    }
    this.checks.push({ ...check, market: market.marketId, recheck: null });
    return Promise.resolve();
  }

  pendingRechecks(market: MarketContext, key: VariantKey): Promise<readonly PendingRecheck[]> {
    return Promise.resolve(
      this.checks
        .filter(
          (c) =>
            c.market === market.marketId &&
            c.productId === key.productId &&
            c.variantId === key.variantId &&
            c.recheck === null &&
            (c.outcome === 'no-reference' || c.outcome === 'reference-unavailable'),
        )
        .map((c) => ({
          recordId: c.recordId,
          seriesId: c.seriesId,
          offerId: c.offerId,
          sellerId: c.sellerId,
          variantId: c.variantId,
        })),
    );
  }

  postReviewFlagsOf(
    market: MarketContext,
    offerId: Id<'Offer'>,
  ): Promise<readonly PostReviewFlag[]> {
    return Promise.resolve(
      this.checks.flatMap(({ market: of, offerId: on, recordId, postReviewReason: reason }) =>
        of === market.marketId && on === offerId && reason !== null ? [{ recordId, reason }] : [],
      ),
    );
  }

  markRechecked(market: MarketContext, recheck: Recheck): Promise<boolean> {
    const check = this.checks.find(
      (c) => c.market === market.marketId && c.recordId === recheck.recordId,
    );
    if (check === undefined || check.recheck !== null) return Promise.resolve(false);
    check.recheck = recheck;
    if (recheck.outcome === 'outside') {
      (check as { postReviewReason: FirstPriceCheck['postReviewReason'] }).postReviewReason =
        'recheck-outside';
    }
    return Promise.resolve(true);
  }
}
