import { addMoney, money, Temporal } from '@mondapac/shared-kernel';
import type { Id, Money } from '@mondapac/shared-kernel';
import type { ReportedFee } from '../domain/courier-invoice-cost';
import type { FleetCode } from '../domain/fleet';
import type { FleetFeeReason } from '../domain/fleet-fee';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  DeliveryFallbackRecord,
  FleetFeeRecord,
  FleetLedgerRepository,
} from '../application/ports/fleet-ledger.repository';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/**
 * {@link FleetLedgerRepository} on `shipping.fleet_fees` and `shipping.delivery_fallbacks`: both
 * insert-only, and a repeat is told apart by the table's own unique key (no read first), so two
 * parallel reports of one fee record it once.
 */
export class PrismaFleetLedgerRepository implements FleetLedgerRepository {
  constructor(private readonly prisma: PrismaService) {}

  async recordFee(market: MarketContext, fee: FleetFeeRecord) {
    const created = await this.prisma.tx(market).shippingFleetFee.createMany({
      data: [
        {
          id: fee.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          fleet: fee.fleet,
          sellerOrderId: fee.sellerOrderId,
          reason: fee.reason,
          amount: fee.amount.amount,
          currency: fee.amount.currency,
          externalRef: fee.externalRef,
          occurredAt: toDate(fee.occurredAt),
          recordedAt: toDate(fee.recordedAt),
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1 ? ('recorded' as const) : ('duplicate' as const);
  }

  async recordFallback(market: MarketContext, fallback: DeliveryFallbackRecord) {
    const created = await this.prisma.tx(market).shippingDeliveryFallback.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          sellerOrderId: fallback.sellerOrderId,
          chargedFleet: fallback.chargedFleet,
          bookedFleet: fallback.bookedFleet,
          chargedQuote: fallback.chargedQuote.amount,
          bookedPrice: fallback.bookedPrice === null ? null : fallback.bookedPrice.amount,
          difference: fallback.difference === null ? null : fallback.difference.amount,
          capMinor: fallback.capMinor,
          overCap: fallback.overCap,
          currency: fallback.chargedQuote.currency,
          recordedAt: toDate(fallback.recordedAt),
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1 ? ('recorded' as const) : ('exists' as const);
  }

  async replaceFallback(market: MarketContext, fallback: DeliveryFallbackRecord) {
    const updated = await this.prisma.tx(market).shippingDeliveryFallback.updateMany({
      where: { marketId: market.marketId, sellerOrderId: fallback.sellerOrderId },
      data: {
        bookedFleet: fallback.bookedFleet,
        bookedPrice: fallback.bookedPrice === null ? null : fallback.bookedPrice.amount,
        difference: fallback.difference === null ? null : fallback.difference.amount,
        capMinor: fallback.capMinor,
        overCap: fallback.overCap,
        recordedAt: toDate(fallback.recordedAt),
      },
    });
    if (updated.count === 0) await this.recordFallback(market, fallback);
  }

  async costsOf(market: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    const ids = [...sellerOrderIds];
    const tx = this.prisma.tx(market);
    const [fallbackRows, feeRows] = await Promise.all([
      tx.shippingDeliveryFallback.findMany({
        where: { marketId: market.marketId, sellerOrderId: { in: ids } },
      }),
      tx.shippingFleetFee.groupBy({
        by: ['sellerOrderId', 'currency', 'fleet', 'reason'],
        where: { marketId: market.marketId, sellerOrderId: { in: ids } },
        _sum: { amount: true },
      }),
    ]);
    const fallbacks = new Map<Id<'SellerOrder'>, DeliveryFallbackRecord>();
    for (const row of fallbackRows) {
      const as = (amount: bigint) => money(amount, row.currency);
      const sellerOrderId = row.sellerOrderId as Id<'SellerOrder'>;
      fallbacks.set(sellerOrderId, {
        sellerOrderId,
        chargedFleet: row.chargedFleet as FleetCode,
        bookedFleet: row.bookedFleet as FleetCode,
        chargedQuote: as(row.chargedQuote),
        bookedPrice: row.bookedPrice === null ? null : as(row.bookedPrice),
        difference: row.difference === null ? null : as(row.difference),
        capMinor: row.capMinor,
        overCap: row.overCap,
        recordedAt: Temporal.Instant.fromEpochMilliseconds(row.recordedAt.getTime()),
      });
    }
    const fees = new Map<Id<'SellerOrder'>, Money>();
    const feesByReason = new Map<Id<'SellerOrder'>, readonly ReportedFee[]>();
    for (const row of feeRows) {
      const sum = row._sum.amount;
      if (sum === null || sum === undefined) continue;
      const sellerOrderId = row.sellerOrderId as Id<'SellerOrder'>;
      const amount = money(sum, row.currency);
      const before = fees.get(sellerOrderId);
      fees.set(sellerOrderId, before === undefined ? amount : addMoney(before, amount));
      feesByReason.set(sellerOrderId, [
        ...(feesByReason.get(sellerOrderId) ?? []),
        // The CHECKs hold both to their closed lists.
        { fleet: row.fleet as FleetCode, reason: row.reason as FleetFeeReason, amount },
      ]);
    }
    return { fallbacks, fees, feesByReason };
  }

  async findFallback(market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    const row = await this.prisma
      .tx(market)
      .shippingDeliveryFallback.findFirst({ where: { marketId: market.marketId, sellerOrderId } });
    if (row === null) return null;
    const as = (amount: bigint) => money(amount, row.currency);
    return {
      sellerOrderId,
      // The CHECKs hold both to the closed list of fleets.
      chargedFleet: row.chargedFleet as FleetCode,
      bookedFleet: row.bookedFleet as FleetCode,
      chargedQuote: as(row.chargedQuote),
      bookedPrice: row.bookedPrice === null ? null : as(row.bookedPrice),
      difference: row.difference === null ? null : as(row.difference),
      capMinor: row.capMinor,
      overCap: row.overCap,
      recordedAt: Temporal.Instant.fromEpochMilliseconds(row.recordedAt.getTime()),
    };
  }

  async feesTotalOf(market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    const rows = await this.prisma.tx(market).shippingFleetFee.groupBy({
      by: ['currency'],
      where: { marketId: market.marketId, sellerOrderId },
      _sum: { amount: true },
    });
    const first = rows[0];
    const sum = first?._sum.amount;
    return first === undefined || sum === null || sum === undefined
      ? null
      : money(sum, first.currency);
  }
}
