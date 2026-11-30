import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { EndedHold } from '../../domain/cool-down-policy';
import { Reservation, type ReleaseCause } from '../../domain/reservation';
import { heldByItem, type HeldLine } from '../../domain/sellable-calculator';
import type {
  CommitAssignment,
  CommittedLineRow,
  ReservationRepository,
  SellUnitRef,
  HeldByState,
} from '../ports/reservation.repository';
import type { StockItemRow } from '../ports/stock.repository';

/**
 * An in-memory {@link ReservationRepository} for the unit specs: the same rules as the Prisma
 * adapter (held sum from the domain's `heldByItem`, guarded release and expiry, one ACTIVE
 * reservation per holder), none of its SQL. PostgreSQL behaviour is in the db-specs.
 */
export class InMemoryReservations implements ReservationRepository {
  /** The stock items, shared with the test; the lock only records the order it was asked in. */
  items: StockItemRow[] = [];
  readonly limits = new Map<Id<'Offer'>, number>();
  readonly stored = new Map<Id<'Reservation'>, Reservation>();
  /** Every `lockItems` call, in order, as the ids the caller passed. */
  readonly lockCalls: (readonly Id<'StockItem'>[])[] = [];
  /** Set to make the next `insert` find a racing reservation of the same holder. */
  holderConflictOnInsert = false;

  itemsOfSellUnits(_m: MarketContext, keys: readonly SellUnitRef[]) {
    const wanted = new Set(keys.map((k) => `${k.offerId}/${k.variantId}`));
    return Promise.resolve(
      this.items
        .filter((i) => wanted.has(`${i.offerId}/${i.variantId}`))
        .sort((a, b) => (a.id < b.id ? -1 : 1)),
    );
  }

  lockItems(_m: MarketContext, ids: readonly Id<'StockItem'>[]) {
    this.lockCalls.push([...ids]);
    const wanted = new Set(ids);
    return Promise.resolve(
      this.items.filter((i) => wanted.has(i.id)).sort((a, b) => (a.id < b.id ? -1 : 1)),
    );
  }

  readonly marked: (readonly Id<'StockItem'>[])[] = [];
  markHoldsChanged(_m: MarketContext, ids: readonly Id<'StockItem'>[]) {
    this.marked.push([...ids]);
    return Promise.resolve();
  }

  heldQuantities(_m: MarketContext, ids: readonly Id<'StockItem'>[], now: Temporal.Instant) {
    const lines: HeldLine[] = [...this.stored.values()].flatMap((r) =>
      r.state.lines.map((line) => ({
        stockItemId: line.stockItemId,
        status: line.status,
        expiresAt: r.state.expiresAt,
        quantity: line.quantity,
      })),
    );
    const held = heldByItem(lines, now);
    return Promise.resolve(new Map(ids.map((id) => [id, held.get(id) ?? 0] as const)));
  }

  heldByState(_m: MarketContext, ids: readonly Id<'StockItem'>[], now: Temporal.Instant) {
    const result = new Map<Id<'StockItem'>, HeldByState>(
      ids.map((id) => [id, { active: 0, committed: 0 }] as const),
    );
    for (const r of this.stored.values()) {
      for (const line of r.state.lines) {
        const at = result.get(line.stockItemId);
        if (at === undefined) continue;
        if (line.status === 'committed') {
          result.set(line.stockItemId, { ...at, committed: at.committed + line.quantity });
        } else if (
          line.status === 'active' &&
          Temporal.Instant.compare(r.state.expiresAt, now) > 0
        ) {
          result.set(line.stockItemId, { ...at, active: at.active + line.quantity });
        }
      }
    }
    return Promise.resolve(result as ReadonlyMap<Id<'StockItem'>, HeldByState>);
  }

  countedUnpaid(
    _m: MarketContext,
    ids: readonly Id<'StockItem'>[],
    now: Temporal.Instant,
    placedAfter: Temporal.Instant,
  ) {
    const result = new Map<Id<'StockItem'>, number>(ids.map((id) => [id, 0] as const));
    for (const r of this.stored.values()) {
      for (const line of r.state.lines) {
        const at = result.get(line.stockItemId);
        if (at === undefined || line.status !== 'active') continue;
        if (Temporal.Instant.compare(r.state.expiresAt, now) <= 0) continue;
        // An ACTIVE line's state change is its placement (the reservation's status change).
        if (Temporal.Instant.compare(r.state.statusChangedAt, placedAfter) <= 0) continue;
        result.set(line.stockItemId, at + line.quantity);
      }
    }
    return Promise.resolve(result as ReadonlyMap<Id<'StockItem'>, number>);
  }

  countAbandonedByHolder(
    _m: MarketContext,
    holder: Id<'Account'>,
    keys: readonly SellUnitRef[],
    since: Temporal.Instant,
  ) {
    const wanted = new Set(keys.map((k) => `${k.offerId}/${k.variantId}`));
    const counts = new Map<string, number>();
    for (const r of this.stored.values()) {
      const { status, holderAccountId, statusChangedAt } = r.state;
      if (holderAccountId !== holder || (status !== 'released' && status !== 'expired')) continue;
      if (Temporal.Instant.compare(statusChangedAt, since) < 0) continue;
      if (r.state.releaseCause === 'superseded') continue;
      for (const key of new Set(r.state.lines.map((l) => `${l.offerId}/${l.variantId}`))) {
        if (wanted.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    return Promise.resolve(counts as ReadonlyMap<string, number>);
  }

  endedHoldsOf(
    _m: MarketContext,
    holder: Id<'Account'>,
    keys: readonly SellUnitRef[],
    since: Temporal.Instant,
  ) {
    const wanted = new Set(keys.map((k) => `${k.offerId}/${k.variantId}`));
    const ended = new Map<string, EndedHold[]>();
    const sorted = [...this.stored.values()].sort((a, b) =>
      Temporal.Instant.compare(a.state.statusChangedAt, b.state.statusChangedAt),
    );
    for (const r of sorted) {
      const { status, holderAccountId, statusChangedAt, releaseCause } = r.state;
      if (holderAccountId !== holder || (status !== 'released' && status !== 'expired')) continue;
      if (Temporal.Instant.compare(statusChangedAt, since) < 0) continue;
      for (const key of new Set(r.state.lines.map((l) => `${l.offerId}/${l.variantId}`))) {
        if (!wanted.has(key)) continue;
        ended.set(key, [
          ...(ended.get(key) ?? []),
          { status, cause: releaseCause, at: statusChangedAt },
        ]);
      }
    }
    return Promise.resolve(ended as ReadonlyMap<string, readonly EndedHold[]>);
  }

  purchaseLimits(_m: MarketContext, offerIds: readonly Id<'Offer'>[]) {
    return Promise.resolve(
      new Map(
        offerIds.flatMap((id) => {
          const limit = this.limits.get(id);
          return limit === undefined ? [] : [[id, limit] as const];
        }),
      ),
    );
  }

  findActiveByHolder(_m: MarketContext, holder: Id<'Account'>) {
    return Promise.resolve(
      [...this.stored.values()].find(
        (r) => r.state.holderAccountId === holder && r.state.status === 'active',
      ) ?? null,
    );
  }

  findById(_m: MarketContext, id: Id<'Reservation'>) {
    return Promise.resolve(this.stored.get(id) ?? null);
  }

  insert(_m: MarketContext, reservation: Reservation) {
    if (this.holderConflictOnInsert) {
      this.holderConflictOnInsert = false;
      return Promise.resolve('holder-conflict' as const);
    }
    this.stored.set(reservation.state.id, reservation);
    return Promise.resolve('inserted' as const);
  }

  releaseActive(
    _m: MarketContext,
    id: Id<'Reservation'>,
    cause: ReleaseCause,
    now: Temporal.Instant,
  ) {
    const found = this.stored.get(id);
    const decision = found?.release(cause, now);
    if (!decision?.ok || decision.value.outcome !== 'released') return Promise.resolve(false);
    this.stored.set(id, decision.value.next);
    return Promise.resolve(true);
  }

  expireDue(_m: MarketContext, ids: readonly Id<'Reservation'>[], now: Temporal.Instant) {
    const changed: Id<'Reservation'>[] = [];
    for (const id of ids) {
      const next = this.stored.get(id)?.expire(now);
      if (next != null) {
        this.stored.set(id, next);
        changed.push(id);
      }
    }
    return Promise.resolve(changed);
  }

  dueForExpiry(_m: MarketContext, now: Temporal.Instant, limit: number) {
    return Promise.resolve(
      [...this.stored.values()].filter((r) => r.isExpiredAt(now)).slice(0, limit),
    );
  }

  liveOnSellUnits(_m: MarketContext, keys: readonly SellUnitRef[], now: Temporal.Instant) {
    const wanted = new Set(keys.map((k) => `${k.offerId}/${k.variantId}`));
    return Promise.resolve(
      [...this.stored.values()].filter(
        (r) =>
          r.isLiveAt(now) && r.state.lines.some((l) => wanted.has(`${l.offerId}/${l.variantId}`)),
      ),
    );
  }

  commit(
    _m: MarketContext,
    id: Id<'Reservation'>,
    assignments: readonly CommitAssignment[],
    now: Temporal.Instant,
  ) {
    const found = this.stored.get(id);
    if (found === undefined) return Promise.resolve(false);
    const { status, releaseCause } = found.state;
    if (!(status === 'active' || status === 'expired' || releaseCause === 'superseded')) {
      return Promise.resolve(false);
    }
    const byLine = new Map(assignments.map((a) => [a.lineId as string, a]));
    this.stored.set(
      id,
      Reservation.fromStored({
        ...found.state,
        status: 'committed',
        statusChangedAt: now,
        version: found.state.version + 1,
        lines: found.state.lines.map((line) => {
          const a = byLine.get(line.id);
          return a === undefined
            ? line
            : {
                ...line,
                status: 'committed' as const,
                orderLineId: a.orderLineId,
                stockItemId: a.stockItemId,
              };
        }),
      }),
    );
    return Promise.resolve(true);
  }

  findLineByOrderLine(_m: MarketContext, orderLineId: string) {
    for (const r of this.stored.values()) {
      const line = r.state.lines.find((l) => l.orderLineId === orderLineId);
      if (line !== undefined) {
        const row: CommittedLineRow = {
          lineId: line.id,
          reservationId: r.state.id,
          offerId: line.offerId,
          variantId: line.variantId,
          stockItemId: line.stockItemId,
          quantity: line.quantity,
          status: line.status,
        };
        return Promise.resolve(row);
      }
    }
    return Promise.resolve(null);
  }

  finishLine(_m: MarketContext, lineId: Id<'ReservationLine'>, to: 'cancelled' | 'fulfilled') {
    for (const r of this.stored.values()) {
      const line = r.state.lines.find((l) => l.id === lineId);
      if (line === undefined) continue;
      if (line.status !== 'committed') return Promise.resolve(false);
      this.stored.set(
        r.state.id,
        Reservation.fromStored({
          ...r.state,
          lines: r.state.lines.map((l) => (l.id === lineId ? { ...l, status: to } : l)),
        }),
      );
      return Promise.resolve(true);
    }
    return Promise.resolve(false);
  }

  /** Every `shipUnits` call, in order. */
  readonly shipped: { id: Id<'StockItem'>; quantity: number }[] = [];
  shipUnits(_m: MarketContext, id: Id<'StockItem'>, quantity: number) {
    const at = this.items.findIndex((i) => i.id === id);
    const item = this.items[at];
    if (item === undefined || item.onHand < quantity) return Promise.resolve(null);
    this.items[at] = { ...item, onHand: item.onHand - quantity, version: item.version + 1 };
    this.shipped.push({ id, quantity });
    return Promise.resolve(item.onHand - quantity);
  }

  pruneTerminal(_m: MarketContext, before: Temporal.Instant, limit: number) {
    const due = [...this.stored.values()]
      .filter(
        (r) =>
          (r.state.status === 'released' || r.state.status === 'expired') &&
          Temporal.Instant.compare(r.state.statusChangedAt, before) < 0,
      )
      .slice(0, limit);
    for (const r of due) this.stored.delete(r.state.id);
    return Promise.resolve(due.length);
  }
}
