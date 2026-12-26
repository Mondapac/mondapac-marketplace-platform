import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { BuyingGateState, BuyingGateStateRepository } from '../application/ports/buying-gate';
import { BUYING_CLOSED_REASONS, type BuyingClosedReason } from '../domain/buying-gate';

function reasonOf(value: string | null): BuyingClosedReason | null {
  if (value === null) return null;
  // No longer a reason (ADR-0073 decision 3.8), but the table's CHECK allows it. Such a seller was
  // closed and never told open again, so the next sweep must see a closed one.
  if (value === 'difference-overdue') return 'not-settled';
  const reason = BUYING_CLOSED_REASONS.find((known) => known === value);
  if (reason === undefined) throw new Error('sellers buying gate: an invalid reason is stored');
  return reason;
}

/** {@link BuyingGateStateRepository} on `sellers.buying_gate_states`. */
export class PrismaBuyingGateStateRepository implements BuyingGateStateRepository {
  constructor(private readonly prisma: PrismaService) {}

  async approvedAfter(
    market: MarketContext,
    after: Id<'Seller'> | null,
    limit: number,
  ): Promise<readonly Id<'Seller'>[]> {
    const rows = await this.prisma.tx(market).sellersSellerFile.findMany({
      where: {
        marketId: market.marketId,
        approvedRevisionId: { not: null },
        ...(after === null ? {} : { sellerId: { gt: after } }),
      },
      orderBy: { sellerId: 'asc' },
      take: limit,
      select: { sellerId: true },
    });
    return rows.map((row) => row.sellerId as Id<'Seller'>);
  }

  async statesOf(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, BuyingGateState>> {
    const rows = await this.prisma.tx(market).sellersBuyingGateState.findMany({
      where: { marketId: market.marketId, sellerId: { in: [...sellerIds] } },
      select: { sellerId: true, closedReason: true, version: true },
    });
    return new Map(
      rows.map((row) => [
        row.sellerId as Id<'Seller'>,
        { reason: reasonOf(row.closedReason), version: row.version },
      ]),
    );
  }

  async save(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    state: BuyingGateState,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const { marketId, tenantId } = market;
    const table = this.prisma.tx(market).sellersBuyingGateState;
    const values = {
      closedReason: state.reason,
      version: state.version,
      changedAt: new Date(at.epochMilliseconds),
    };
    const { count } =
      state.version === 1
        ? await table.createMany({
            data: [{ marketId, tenantId, sellerId, ...values }],
            skipDuplicates: true,
          })
        : await table.updateMany({
            where: { marketId, sellerId, version: state.version - 1 },
            data: values,
          });
    return count === 1;
  }
}
