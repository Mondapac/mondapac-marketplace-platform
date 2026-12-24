import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { CountedOrder } from '../../domain/counting/counted-order';
import type { CountingWindow } from '../../domain/counting/purchase-totals';
import type { CountedOrdersRepository, CountingSweep } from '../ports/counted-orders.repository';

/** Tests only: {@link CountedOrdersRepository} in memory, per Market, with its write rules. */
export class InMemoryCountedOrders implements CountedOrdersRepository {
  readonly rows = new Map<string, CountedOrder & { readonly marketId: string }>();
  readonly sweeps = new Map<string, CountingSweep>();

  #of(market: MarketContext) {
    return [...this.rows.values()].filter((row) => row.marketId === market.marketId);
  }

  findMany(market: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    return Promise.resolve(
      this.#of(market)
        .filter((row) => sellerOrderIds.includes(row.sellerOrderId))
        .map(({ marketId: _marketId, ...row }) => row),
    );
  }

  addMissing(market: MarketContext, rows: readonly CountedOrder[]) {
    let added = 0;
    for (const row of rows) {
      const key = `${market.marketId}:${row.sellerOrderId}`;
      if (this.rows.has(key)) continue;
      this.rows.set(key, { ...row, marketId: market.marketId });
      added += 1;
    }
    return Promise.resolve(added);
  }

  raiseRefunds(market: MarketContext, row: CountedOrder) {
    const key = `${market.marketId}:${row.sellerOrderId}`;
    const old = this.rows.get(key);
    if (
      old === undefined ||
      old.refundedGoods > row.refundedGoods ||
      old.refundKeptForLevel > row.refundKeptForLevel ||
      (old.refundedGoods === row.refundedGoods && old.refundKeptForLevel === row.refundKeptForLevel)
    ) {
      return Promise.resolve(false);
    }
    this.rows.set(key, {
      ...old,
      refundedGoods: row.refundedGoods,
      refundKeptForLevel: row.refundKeptForLevel,
    });
    return Promise.resolve(true);
  }

  removeAllOf(market: MarketContext, accountIds: readonly Id<'Account'>[]) {
    const gone = this.#of(market).filter((row) => accountIds.includes(row.accountId));
    for (const row of gone) this.rows.delete(`${market.marketId}:${row.sellerOrderId}`);
    return Promise.resolve(gone.length);
  }

  ofOrdersInWindow(market: MarketContext, accountId: Id<'Account'>, window: CountingWindow) {
    const own = this.#of(market).filter((row) => row.accountId === accountId);
    const inside = (at: Temporal.Instant) =>
      at.epochMilliseconds >= window.since.epochMilliseconds &&
      at.epochMilliseconds < window.until.epochMilliseconds;
    const orders = new Set(own.filter((row) => inside(row.deliveredAt)).map((row) => row.orderId));
    return Promise.resolve(own.filter((row) => orders.has(row.orderId)));
  }

  sweep(market: MarketContext) {
    return Promise.resolve(this.sweeps.get(market.marketId) ?? null);
  }

  startSweep(market: MarketContext, sweep: CountingSweep, previous: CountingSweep | null) {
    const stored = this.sweeps.get(market.marketId) ?? null;
    if (stored?.startedAt.epochMilliseconds !== previous?.startedAt.epochMilliseconds) {
      return Promise.resolve(false);
    }
    this.sweeps.set(market.marketId, sweep);
    return Promise.resolve(true);
  }

  advanceSweep(market: MarketContext, sweep: CountingSweep) {
    const stored = this.sweeps.get(market.marketId);
    if (
      stored === undefined ||
      stored.finishedAt !== null ||
      stored.startedAt.epochMilliseconds !== sweep.startedAt.epochMilliseconds
    ) {
      return Promise.resolve(false);
    }
    this.sweeps.set(market.marketId, sweep);
    return Promise.resolve(true);
  }
}
