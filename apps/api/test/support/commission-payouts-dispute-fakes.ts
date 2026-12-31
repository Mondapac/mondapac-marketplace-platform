import { encodePayload, Temporal } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Id,
  MarketContext,
  PendingEvent as OutboxEvent,
} from '@mondapac/shared-kernel';
import type {
  DisputeSource,
  OrderPaymentAnswer,
  OrderPaymentLookup,
  ProviderDispute,
} from '../../src/modules/commission-payouts/application/ports/dispute-source';
import type {
  DisputeRepository,
  SellerOrderRef,
} from '../../src/modules/commission-payouts/application/ports/dispute.repository';
import type { LedgerRepository } from '../../src/modules/commission-payouts/application/ports/ledger.repository';
import type { SellerNames } from '../../src/modules/commission-payouts/application/ports/seller-names';
import type {
  DisputeBucket,
  DisputeCase,
  DisputeDecision,
} from '../../src/modules/commission-payouts/domain/dispute';
import { COMMISSION_PAYOUTS_EVENTS } from '../../src/modules/commission-payouts/domain/events';
import {
  netBySellerOrder,
  type LedgerEntry,
} from '../../src/modules/commission-payouts/domain/ledger';
import type { AdminNames } from '../../src/modules/commission-payouts/application/ports/admin-names';
import type {
  OrderLabels,
  OrderOfReference,
  SellerOrderLabel,
} from '../../src/modules/commission-payouts/application/ports/order-labels';
import type { OutboxWriter } from '../../src/platform/events/outbox-writer';
import type { SecurityEventInput } from '../../src/platform/security-events/security-event-catalogue';
import type { SecurityEvents } from '../../src/platform/security-events/security-events';

// In-memory stand-ins for the package 8b ports, keyed by Market like the real tables. The seller
// orders of an order come from the ledger fake, as they do from the ledger table.

const scoped = (market: MarketContext, id: string) => `${market.marketId}:${id}`;

/** A ledger keyed by Market, insert-only with the real unique key (NULLS NOT DISTINCT). */
export class MarketLedger implements LedgerRepository {
  recordPlatformBorne(): Promise<void> {
    return Promise.resolve();
  }
  readonly rows = new Map<string, LedgerEntry[]>();
  private of(market: MarketContext): LedgerEntry[] {
    let rows = this.rows.get(market.marketId);
    if (rows === undefined) {
      rows = [];
      this.rows.set(market.marketId, rows);
    }
    return rows;
  }
  all(market: MarketContext): readonly LedgerEntry[] {
    return this.of(market);
  }
  hasSellerOrder(market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    return Promise.resolve(this.of(market).some((r) => r.sellerOrderId === sellerOrderId));
  }
  netBySellerOrder(market: MarketContext, sellerId: Id<'Seller'>, currency: string) {
    return Promise.resolve(netBySellerOrder(this.of(market), sellerId, currency));
  }
  sellerOfSellerOrder(market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    return Promise.resolve(
      this.of(market).find((r) => r.sellerOrderId === sellerOrderId)?.sellerId ?? null,
    );
  }
  listSellerOrder(market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    return Promise.resolve(this.of(market).filter((r) => r.sellerOrderId === sellerOrderId));
  }
  append(market: MarketContext, entries: readonly LedgerEntry[]) {
    let count = 0;
    for (const entry of entries) {
      const clash = this.of(market).some(
        (r) =>
          r.sellerOrderId === entry.sellerOrderId &&
          r.kind === entry.kind &&
          r.orderLineId === entry.orderLineId &&
          r.sourceId === entry.sourceId,
      );
      if (!clash) {
        this.of(market).push(entry);
        count += 1;
      }
    }
    return Promise.resolve(count);
  }
  list(): Promise<readonly LedgerEntry[]> {
    return Promise.resolve([]);
  }
  sums() {
    return Promise.resolve([]);
  }
  savingsBetween(_m: MarketContext, _s: Id<'Seller'>, windows: readonly unknown[]) {
    return Promise.resolve(windows.map(() => []));
  }
}

export class MemoryDisputes implements DisputeRepository {
  readonly cases = new Map<string, DisputeCase>();
  readonly decisions: { market: string; decision: DisputeDecision }[] = [];
  constructor(private readonly ledger: MarketLedger) {}

  find(market: MarketContext, disputeId: Id<'Dispute'>) {
    return Promise.resolve(this.cases.get(scoped(market, disputeId)) ?? null);
  }
  insert(market: MarketContext, dispute: DisputeCase) {
    if (this.cases.has(scoped(market, dispute.disputeId))) return Promise.resolve(false);
    this.cases.set(scoped(market, dispute.disputeId), dispute);
    return Promise.resolve(true);
  }
  refresh(market: MarketContext, next: DisputeCase) {
    const stored = this.cases.get(scoped(market, next.disputeId));
    if (stored === undefined || stored.lastSyncedVersion > next.lastSyncedVersion) {
      return Promise.resolve(false);
    }
    this.cases.set(scoped(market, next.disputeId), next);
    return Promise.resolve(true);
  }
  setBucket(
    market: MarketContext,
    disputeId: Id<'Dispute'>,
    bucket: DisputeBucket,
    now: DisputeCase['updatedAt'],
  ) {
    const stored = this.cases.get(scoped(market, disputeId));
    if (stored !== undefined) {
      this.cases.set(scoped(market, disputeId), { ...stored, bucket, updatedAt: now });
    }
    return Promise.resolve();
  }
  findMany(market: MarketContext, disputeIds: readonly Id<'Dispute'>[]) {
    return Promise.resolve(disputeIds.flatMap((id) => this.cases.get(scoped(market, id)) ?? []));
  }
  sellerOrdersOfOrder(market: MarketContext, orderId: Id<'Order'>) {
    return this.sellerOrdersOfOrders(market, [orderId]);
  }
  sellerOrdersOfOrders(market: MarketContext, orderIds: readonly Id<'Order'>[]) {
    const seen = new Set<string>();
    const refs: SellerOrderRef[] = [];
    for (const row of this.ledger.all(market)) {
      if (orderIds.includes(row.orderId) && !seen.has(row.sellerOrderId)) {
        seen.add(row.sellerOrderId);
        refs.push({
          sellerOrderId: row.sellerOrderId,
          sellerId: row.sellerId,
          orderId: row.orderId,
        });
      }
    }
    return Promise.resolve(refs);
  }
  decisionsOf(market: MarketContext, disputeId: Id<'Dispute'>) {
    return Promise.resolve(
      this.decisions
        .filter((d) => d.market === market.marketId && d.decision.disputeId === disputeId)
        .map((d) => d.decision),
    );
  }
  decisionsForSeller(market: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(
      this.decisions
        .filter((d) => d.market === market.marketId && d.decision.sellerId === sellerId)
        .map((d) => d.decision),
    );
  }
  sellerOrdersDecidedSince(market: MarketContext, since: Temporal.Instant, limit: number) {
    const ids = this.decisions
      .filter(
        (d) =>
          d.market === market.marketId &&
          Temporal.Instant.compare(d.decision.decidedAt, since) >= 0,
      )
      .sort((a, b) => Temporal.Instant.compare(b.decision.decidedAt, a.decision.decidedAt))
      .slice(0, limit)
      .map((d) => d.decision.sellerOrderId);
    return Promise.resolve([...new Set(ids)]);
  }
  sellerFaultDecisionTimes(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    from: Temporal.Instant,
    to: Temporal.Instant,
    limit: number,
  ) {
    const mine = this.decisions
      .filter((d) => d.market === market.marketId && d.decision.sellerId === sellerId)
      .map((d) => d.decision);
    const reversed = new Set(mine.map((d) => d.supersedes).filter((id) => id !== null));
    const times = mine
      .filter(
        (d) =>
          d.bearer === 'seller' &&
          !reversed.has(d.id) &&
          Temporal.Instant.compare(d.decidedAt, from) >= 0 &&
          Temporal.Instant.compare(d.decidedAt, to) < 0,
      )
      .map((d) => d.decidedAt);
    if (times.length > limit) return Promise.reject(new RangeError('too many decisions'));
    return Promise.resolve(times);
  }
  lockForDecision(market: MarketContext, disputeId: Parameters<DisputeRepository['find']>[1]) {
    // Units run one at a time in the fakes: there is nothing to wait for.
    return Promise.resolve(this.cases.has(scoped(market, disputeId)));
  }
  lockCase(market: MarketContext, disputeId: Parameters<DisputeRepository['find']>[1]) {
    return Promise.resolve(this.cases.has(scoped(market, disputeId)));
  }
  insertDecision(market: MarketContext, decision: DisputeDecision) {
    // The two partial unique indexes: one first decision, one reversal, per seller order.
    const clash = this.decisions.some(
      (d) =>
        d.market === market.marketId &&
        d.decision.disputeId === decision.disputeId &&
        d.decision.sellerOrderId === decision.sellerOrderId &&
        (d.decision.supersedes === null) === (decision.supersedes === null),
    );
    if (clash) return Promise.resolve(false);
    this.decisions.push({ market: market.marketId, decision });
    return Promise.resolve(true);
  }
}

/** The disputes payments would answer, set by the test; a missing one is unknown. */
export class FakeDisputeSource implements DisputeSource {
  readonly disputes = new Map<string, ProviderDispute>();
  unavailable = false;
  read(_context: CallContext, disputeId: string) {
    if (this.unavailable) return Promise.resolve('unavailable' as const);
    return Promise.resolve(this.disputes.get(disputeId) ?? null);
  }
}

export class FakeOrderLookup implements OrderPaymentLookup {
  readonly intents = new Map<string, string | null>();
  /** Orders that were never confirmed. */
  readonly unpaid = new Set<string>();
  unavailable = false;
  paymentIntentOf(
    _context: CallContext,
    orderId: string,
  ): Promise<OrderPaymentAnswer | 'unavailable'> {
    if (this.unavailable) return Promise.resolve('unavailable');
    if (!this.intents.has(orderId)) return Promise.resolve({ known: false });
    return Promise.resolve({
      known: true,
      paymentIntentId: this.intents.get(orderId) ?? null,
      confirmed: !this.unpaid.has(orderId),
    });
  }
}

export class FakeSellerNames implements SellerNames {
  readonly names = new Map<string, string>();
  unavailable = false;
  storeNames(_context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    if (this.unavailable) return Promise.resolve('unavailable' as const);
    return Promise.resolve(
      new Map(sellerIds.map((id) => [id, this.names.get(id) ?? null] as const)),
    );
  }
}

/** Ordering's references as this module reads them; `allowed` is ordering.order.view. */
export class FakeOrderLabels implements OrderLabels {
  readonly orders = new Map<string, string>();
  readonly sellerOrders = new Map<string, SellerOrderLabel>();
  allowed = true;
  down = false;
  /** Called on every read, to check where it runs. */
  onRead: () => void = () => undefined;

  labelsOf(_context: CallContext, ids: Parameters<OrderLabels['labelsOf']>[1]) {
    this.onRead();
    const pick = <T>(from: ReadonlyMap<string, T>, wanted: readonly string[] = []) =>
      new Map(
        wanted.flatMap((id) => {
          const label = this.allowed && !this.down ? from.get(id) : undefined;
          return label === undefined ? [] : [[id, label] as const];
        }),
      );
    return Promise.resolve({
      orders: pick(this.orders, ids.orderIds),
      sellerOrders: pick(this.sellerOrders, ids.sellerOrderIds),
    });
  }

  orderOf(_context: CallContext, reference: string): Promise<OrderOfReference> {
    this.onRead();
    if (this.down) return Promise.reject(new Error('ordering is down'));
    if (!this.allowed) return Promise.resolve({ kind: 'not-allowed' });
    const found = [...this.orders].find(([, label]) => label === reference);
    return Promise.resolve(
      found === undefined
        ? { kind: 'unknown' }
        : { kind: 'found', orderId: found[0] as Id<'Order'> },
    );
  }
}

export class FakeAdminNames implements AdminNames {
  readonly names = new Map<string, string>();
  onRead: () => void = () => undefined;
  namesOf(_context: CallContext, accountIds: readonly Id<'Account'>[]) {
    this.onRead();
    return Promise.resolve(
      new Map(
        accountIds.flatMap((id) => {
          const name = this.names.get(id);
          return name === undefined ? [] : [[id, name] as const];
        }),
      ),
    );
  }
}

export class RecordingCpOutbox implements OutboxWriter {
  readonly events: OutboxEvent[] = [];
  append(_context: CallContext, events: readonly OutboxEvent[]): Promise<void> {
    for (const event of events) {
      const definition = COMMISSION_PAYOUTS_EVENTS.find((d) => d.type === event.type);
      if (definition === undefined) throw new Error(`outbox: unknown type ${event.type}`);
      const checked = encodePayload(definition.fields, event.payload, {
        isKnownPermissionKey: () => false,
      });
      if (!checked.ok) throw new Error(`outbox: ${JSON.stringify(checked.error)}`);
      this.events.push(event);
    }
    return Promise.resolve();
  }
}

export class RecordingSecurityEvents implements SecurityEvents {
  readonly events: SecurityEventInput[] = [];
  record(_context: CallContext, event: SecurityEventInput): Promise<void> {
    this.events.push(event);
    return Promise.resolve();
  }
}
