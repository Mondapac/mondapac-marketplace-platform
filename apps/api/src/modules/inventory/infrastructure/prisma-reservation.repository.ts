import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import { Temporal as T } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CommitAssignment,
  CommittedLineRow,
  ReservationRepository,
  SellUnitRef,
  HeldByState,
} from '../application/ports/reservation.repository';
import type { StockItemRow } from '../application/ports/stock.repository';
import {
  Reservation,
  type ReleaseCause,
  type ReservationLineStatus,
  type ReservationStatus,
} from '../domain/reservation';
import type { EndedHold } from '../domain/cool-down-policy';
import { MAX_STOCK_ITEM_IDS } from './lock-limits';
import { countedUnpaidOf, heldByStateOf, heldQuantitiesOf } from './held-sum';
import { toStockItemRow } from './prisma-stock.repository';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant => T.Instant.fromEpochMilliseconds(date.getTime());

/** The most ids the lock statement takes (data design 4.3); a longer list is a caller bug. */
const MAX_LOCKED_STOCK_ITEMS = MAX_STOCK_ITEM_IDS;

interface HeaderRow {
  readonly id: string;
  readonly holderAccountId: string;
  readonly checkoutRef: string;
  readonly status: string;
  readonly releaseCause: string | null;
  readonly expiresAt: Date;
  readonly createdAt: Date;
  readonly statusChangedAt: Date;
  readonly version: number;
  readonly lines: readonly {
    readonly id: string;
    readonly offerId: string;
    readonly variantId: string;
    readonly stockItemId: string;
    readonly quantity: number;
    readonly state: string;
    readonly orderLineId: string | null;
  }[];
}

function toReservation(row: HeaderRow): Reservation {
  return Reservation.fromStored({
    id: row.id as Id<'Reservation'>,
    holderAccountId: row.holderAccountId as Id<'Account'>,
    checkoutRef: row.checkoutRef,
    status: row.status as ReservationStatus,
    releaseCause: row.releaseCause as ReleaseCause | null,
    expiresAt: toInstant(row.expiresAt),
    createdAt: toInstant(row.createdAt),
    statusChangedAt: toInstant(row.statusChangedAt),
    version: row.version,
    lines: [...row.lines]
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((line) => ({
        id: line.id as Id<'ReservationLine'>,
        offerId: line.offerId as Id<'Offer'>,
        variantId: line.variantId as Id<'Variant'>,
        stockItemId: line.stockItemId as Id<'StockItem'>,
        quantity: line.quantity,
        status: line.state as ReservationLineStatus,
        orderLineId: line.orderLineId,
      })),
  });
}

/**
 * {@link ReservationRepository} on `inventory.reservations`, `reservation_lines` and
 * `offer_purchase_limits` (data design 3.6 to 3.8, 4.4). Every statement goes through
 * `PrismaService.tx(market)` with `marketId` at the top level of `where`; the lock is the named
 * statement `inventory.lock-stock-items`.
 */
export class PrismaReservationRepository implements ReservationRepository {
  constructor(private readonly prisma: PrismaService) {}

  async itemsOfSellUnits(
    market: MarketContext,
    keys: readonly SellUnitRef[],
  ): Promise<readonly StockItemRow[]> {
    if (keys.length === 0) return [];
    const wanted = new Set(keys.map((key) => `${key.offerId}/${key.variantId}`));
    const rows = await this.prisma.tx(market).inventoryStockItem.findMany({
      where: {
        marketId: market.marketId,
        offerId: { in: [...new Set(keys.map((key) => key.offerId))] },
        variantId: { in: [...new Set(keys.map((key) => key.variantId))] },
      },
      orderBy: { id: 'asc' },
    });
    return rows
      .filter((row) => wanted.has(`${row.offerId}/${row.variantId}`))
      .map((row) =>
        toStockItemRow({
          id: row.id,
          offerId: row.offerId,
          variantId: row.variantId,
          sourceId: row.sourceId,
          sellerId: row.sellerId,
          onHand: row.onHand,
          retiredAt: row.retiredAt,
          version: row.version,
        }),
      );
  }

  async lockItems(
    market: MarketContext,
    ids: readonly Id<'StockItem'>[],
  ): Promise<readonly StockItemRow[]> {
    const unique = [...new Set(ids)].sort();
    if (unique.length === 0) return [];
    if (unique.length > MAX_LOCKED_STOCK_ITEMS) {
      throw new Error(
        'inventory: a reservation unit asked to lock more items than the statement takes',
      );
    }
    // One statement, `ORDER BY id`: the global lock order that rules out deadlocks (L2).
    const locked = await this.prisma.namedQuery(market, 'inventory.lock-stock-items', {
      ids: unique,
    });
    // Under the lock: tell SERIALIZABLE stock units that holds may have changed (H1).
    await this.markHoldsChanged(market, unique);
    return locked.map(toStockItemRow);
  }

  async markHoldsChanged(market: MarketContext, ids: readonly Id<'StockItem'>[]): Promise<void> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return;
    // Not `version`: a hold must not make the seller's stock form stale (design C5).
    await this.prisma.tx(market).inventoryStockItem.updateMany({
      where: { marketId: market.marketId, id: { in: unique } },
      data: { holdSeq: { increment: 1 } },
    });
  }

  heldQuantities(
    market: MarketContext,
    ids: readonly Id<'StockItem'>[],
    now: Temporal.Instant,
  ): Promise<ReadonlyMap<Id<'StockItem'>, number>> {
    return heldQuantitiesOf(this.prisma, market, ids, now);
  }

  heldByState(
    market: MarketContext,
    ids: readonly Id<'StockItem'>[],
    now: Temporal.Instant,
  ): Promise<ReadonlyMap<Id<'StockItem'>, HeldByState>> {
    return heldByStateOf(this.prisma, market, ids, now);
  }

  countedUnpaid(
    market: MarketContext,
    ids: readonly Id<'StockItem'>[],
    now: Temporal.Instant,
    placedAfter: Temporal.Instant,
  ): Promise<ReadonlyMap<Id<'StockItem'>, number>> {
    return countedUnpaidOf(this.prisma, market, ids, now, placedAfter);
  }

  async countAbandonedByHolder(
    market: MarketContext,
    holderAccountId: Id<'Account'>,
    keys: readonly SellUnitRef[],
    since: Temporal.Instant,
  ): Promise<ReadonlyMap<string, number>> {
    if (keys.length === 0) return new Map();
    const wanted = new Set(keys.map((key) => `${key.offerId}/${key.variantId}`));
    const rows = await this.prisma.tx(market).inventoryReservation.findMany({
      where: {
        marketId: market.marketId,
        holderAccountId,
        status: { in: ['released', 'expired'] },
        statusChangedAt: { gte: toDate(since) },
        // `NOT cause = 'superseded'` would drop the NULL cause of an expired reservation.
        OR: [{ releaseCause: null }, { releaseCause: { not: 'superseded' } }],
        lines: {
          some: {
            offerId: { in: [...new Set(keys.map((key) => key.offerId))] },
            variantId: { in: [...new Set(keys.map((key) => key.variantId))] },
          },
        },
      },
      select: { lines: { select: { offerId: true, variantId: true } } },
    });
    const counts = new Map<string, number>();
    for (const row of rows) {
      const own = new Set(row.lines.map((line) => `${line.offerId}/${line.variantId}`));
      for (const key of own) {
        if (wanted.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    return counts;
  }

  async endedHoldsOf(
    market: MarketContext,
    holderAccountId: Id<'Account'>,
    keys: readonly SellUnitRef[],
    since: Temporal.Instant,
  ): Promise<ReadonlyMap<string, readonly EndedHold[]>> {
    if (keys.length === 0) return new Map();
    const wanted = new Set(keys.map((key) => `${key.offerId}/${key.variantId}`));
    const offerIds = [...new Set(keys.map((key) => key.offerId))];
    const variantIds = [...new Set(keys.map((key) => key.variantId))];
    // Two bounded reads (Mojtaba F1, review of PR 1531). The headers come through the partial
    // index (market_id, holder_account_id, status_changed_at) WHERE status IN ('released',
    // 'expired'): at most the holder's reserves in 2 x hours, capped by the reserve rate limits.
    // The lines are then read by their unique key prefix (market_id, reservation_id) in one
    // statement; a nested select would repeat the composite relation key as parallel IN lists,
    // which PostgreSQL turns into a sequential scan of the lines table past about 60 headers. The
    // two offer/variant IN lists allow mismatched pairs, so the exact pair is checked below.
    const tx = this.prisma.tx(market);
    const rows = await tx.inventoryReservation.findMany({
      where: {
        marketId: market.marketId,
        holderAccountId,
        status: { in: ['released', 'expired'] },
        statusChangedAt: { gte: toDate(since) },
        lines: { some: { offerId: { in: offerIds }, variantId: { in: variantIds } } },
      },
      orderBy: { statusChangedAt: 'asc' },
      select: { id: true, status: true, releaseCause: true, statusChangedAt: true },
    });
    if (rows.length === 0) return new Map();
    const lines = await tx.inventoryReservationLine.findMany({
      where: {
        marketId: market.marketId,
        reservationId: { in: rows.map((row) => row.id) },
        offerId: { in: offerIds },
        variantId: { in: variantIds },
      },
      select: { reservationId: true, offerId: true, variantId: true },
    });
    const keysOf = new Map<string, Set<string>>();
    for (const line of lines) {
      const key = `${line.offerId}/${line.variantId}`;
      if (!wanted.has(key)) continue;
      keysOf.set(line.reservationId, (keysOf.get(line.reservationId) ?? new Set()).add(key));
    }
    const ended = new Map<string, EndedHold[]>();
    for (const row of rows) {
      const hold: EndedHold = {
        status: row.status as EndedHold['status'],
        cause: row.releaseCause as ReleaseCause | null,
        at: toInstant(row.statusChangedAt),
      };
      for (const key of keysOf.get(row.id) ?? []) {
        ended.set(key, [...(ended.get(key) ?? []), hold]);
      }
    }
    return ended;
  }

  async purchaseLimits(
    market: MarketContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<ReadonlyMap<Id<'Offer'>, number>> {
    if (offerIds.length === 0) return new Map();
    const rows = await this.prisma.tx(market).inventoryOfferPurchaseLimit.findMany({
      where: { marketId: market.marketId, offerId: { in: [...new Set(offerIds)] } },
      select: { offerId: true, maxPerCustomer: true },
    });
    return new Map(rows.map((row) => [row.offerId as Id<'Offer'>, row.maxPerCustomer] as const));
  }

  async findActiveByHolder(
    market: MarketContext,
    holderAccountId: Id<'Account'>,
  ): Promise<Reservation | null> {
    const row = await this.prisma.tx(market).inventoryReservation.findFirst({
      where: { marketId: market.marketId, holderAccountId, status: 'active' },
      include: { lines: true },
    });
    return row === null ? null : toReservation(row);
  }

  async findById(market: MarketContext, id: Id<'Reservation'>): Promise<Reservation | null> {
    const row = await this.prisma.tx(market).inventoryReservation.findFirst({
      where: { marketId: market.marketId, id },
      include: { lines: true },
    });
    return row === null ? null : toReservation(row);
  }

  async insert(
    market: MarketContext,
    reservation: Reservation,
  ): Promise<'inserted' | 'holder-conflict'> {
    const { state } = reservation;
    // `skipDuplicates` is ON CONFLICT DO NOTHING: a racing ACTIVE reservation of the same holder
    // leaves a count of 0 instead of an aborted transaction (the partial unique key, 3.6).
    const { count } = await this.prisma.tx(market).inventoryReservation.createMany({
      data: [
        {
          id: state.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          holderAccountId: state.holderAccountId,
          checkoutRef: state.checkoutRef,
          status: state.status,
          releaseCause: state.releaseCause,
          expiresAt: toDate(state.expiresAt),
          createdAt: toDate(state.createdAt),
          statusChangedAt: toDate(state.statusChangedAt),
          version: state.version,
        },
      ],
      skipDuplicates: true,
    });
    if (count === 0) return 'holder-conflict';
    await this.prisma.tx(market).inventoryReservationLine.createMany({
      data: state.lines.map((line) => ({
        id: line.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        reservationId: state.id,
        expiresAt: toDate(state.expiresAt),
        offerId: line.offerId,
        variantId: line.variantId,
        stockItemId: line.stockItemId,
        quantity: line.quantity,
        state: line.status,
        orderLineId: null,
        stateChangedAt: toDate(state.statusChangedAt),
      })),
    });
    return 'inserted';
  }

  async releaseActive(
    market: MarketContext,
    id: Id<'Reservation'>,
    cause: ReleaseCause,
    now: Temporal.Instant,
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).inventoryReservation.updateMany({
      where: { marketId: market.marketId, id, status: 'active' },
      data: {
        status: 'released',
        releaseCause: cause,
        statusChangedAt: toDate(now),
        version: { increment: 1 },
      },
    });
    if (count === 0) return false;
    await this.prisma.tx(market).inventoryReservationLine.updateMany({
      where: { marketId: market.marketId, reservationId: id, state: 'active' },
      data: { state: 'released', stateChangedAt: toDate(now) },
    });
    return true;
  }

  async commit(
    market: MarketContext,
    id: Id<'Reservation'>,
    assignments: readonly CommitAssignment[],
    now: Temporal.Instant,
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).inventoryReservation.updateMany({
      where: {
        marketId: market.marketId,
        id,
        OR: [
          { status: 'active' },
          { status: 'expired' },
          { status: 'released', releaseCause: 'superseded' },
        ],
      },
      data: { status: 'committed', statusChangedAt: toDate(now), version: { increment: 1 } },
    });
    if (count === 0) return false;
    for (const assignment of assignments) {
      await this.prisma.tx(market).inventoryReservationLine.updateMany({
        where: { marketId: market.marketId, reservationId: id, id: assignment.lineId },
        data: {
          state: 'committed',
          orderLineId: assignment.orderLineId,
          stockItemId: assignment.stockItemId,
          stateChangedAt: toDate(now),
        },
      });
    }
    return true;
  }

  async findLineByOrderLine(
    market: MarketContext,
    orderLineId: string,
  ): Promise<CommittedLineRow | null> {
    const row = await this.prisma.tx(market).inventoryReservationLine.findFirst({
      where: { marketId: market.marketId, orderLineId },
    });
    if (row === null) return null;
    return {
      lineId: row.id as Id<'ReservationLine'>,
      reservationId: row.reservationId as Id<'Reservation'>,
      offerId: row.offerId as Id<'Offer'>,
      variantId: row.variantId as Id<'Variant'>,
      stockItemId: row.stockItemId as Id<'StockItem'>,
      quantity: row.quantity,
      status: row.state as ReservationLineStatus,
    };
  }

  async finishLine(
    market: MarketContext,
    lineId: Id<'ReservationLine'>,
    to: 'cancelled' | 'fulfilled',
    now: Temporal.Instant,
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).inventoryReservationLine.updateMany({
      where: { marketId: market.marketId, id: lineId, state: 'committed' },
      data: { state: to, stateChangedAt: toDate(now) },
    });
    return count === 1;
  }

  async shipUnits(
    market: MarketContext,
    id: Id<'StockItem'>,
    quantity: number,
  ): Promise<number | null> {
    // The caller holds the item's lock. Retired items ship too: their committed lines still work
    // (design 3.3). The version moves, so a seller form read before the shipment is stale (C5).
    const { count } = await this.prisma.tx(market).inventoryStockItem.updateMany({
      where: { marketId: market.marketId, id, onHand: { gte: quantity } },
      data: { onHand: { decrement: quantity }, version: { increment: 1 } },
    });
    if (count === 0) return null;
    const row = await this.prisma.tx(market).inventoryStockItem.findFirstOrThrow({
      where: { marketId: market.marketId, id },
      select: { onHand: true },
    });
    return row.onHand;
  }

  async pruneTerminal(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<number> {
    const due = await this.prisma.tx(market).inventoryReservation.findMany({
      where: {
        marketId: market.marketId,
        status: { in: ['released', 'expired'] },
        statusChangedAt: { lt: toDate(before) },
      },
      orderBy: { statusChangedAt: 'asc' },
      take: limit,
      select: { id: true },
    });
    if (due.length === 0) return 0;
    // The status guard repeats, so a row that changed since the read is left alone.
    const { count } = await this.prisma.tx(market).inventoryReservation.deleteMany({
      where: {
        marketId: market.marketId,
        id: { in: due.map((row) => row.id) },
        status: { in: ['released', 'expired'] },
      },
    });
    return count;
  }

  async expireDue(
    market: MarketContext,
    ids: readonly Id<'Reservation'>[],
    now: Temporal.Instant,
  ): Promise<readonly Id<'Reservation'>[]> {
    if (ids.length === 0) return [];
    // The caller holds the stock locks; `status = 'active'` is the guard, so two runs of the job
    // change each row once (design 11).
    const changed: Id<'Reservation'>[] = [];
    for (const id of new Set(ids)) {
      const { count } = await this.prisma.tx(market).inventoryReservation.updateMany({
        where: { marketId: market.marketId, id, status: 'active', expiresAt: { lte: toDate(now) } },
        data: { status: 'expired', statusChangedAt: toDate(now), version: { increment: 1 } },
      });
      if (count === 1) changed.push(id);
    }
    if (changed.length > 0) {
      await this.prisma.tx(market).inventoryReservationLine.updateMany({
        where: { marketId: market.marketId, reservationId: { in: changed }, state: 'active' },
        data: { state: 'expired', stateChangedAt: toDate(now) },
      });
    }
    return changed;
  }

  async dueForExpiry(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly Reservation[]> {
    const rows = await this.prisma.tx(market).inventoryReservation.findMany({
      where: { marketId: market.marketId, status: 'active', expiresAt: { lte: toDate(now) } },
      orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
      take: limit,
      include: { lines: true },
    });
    return rows.map(toReservation);
  }

  async liveOnSellUnits(
    market: MarketContext,
    keys: readonly SellUnitRef[],
    now: Temporal.Instant,
  ): Promise<readonly Reservation[]> {
    if (keys.length === 0) return [];
    const wanted = new Set(keys.map((key) => `${key.offerId}/${key.variantId}`));
    const hits = await this.prisma.tx(market).inventoryReservationLine.findMany({
      where: {
        marketId: market.marketId,
        state: 'active',
        expiresAt: { gt: toDate(now) },
        offerId: { in: [...new Set(keys.map((key) => key.offerId))] },
        variantId: { in: [...new Set(keys.map((key) => key.variantId))] },
      },
      select: { reservationId: true, offerId: true, variantId: true },
    });
    const reservationIds = [
      ...new Set(
        hits
          .filter((hit) => wanted.has(`${hit.offerId}/${hit.variantId}`))
          .map((hit) => hit.reservationId),
      ),
    ];
    if (reservationIds.length === 0) return [];
    const rows = await this.prisma.tx(market).inventoryReservation.findMany({
      where: { marketId: market.marketId, id: { in: reservationIds }, status: 'active' },
      orderBy: { id: 'asc' },
      include: { lines: true },
    });
    return rows.map(toReservation);
  }
}
