import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { AccountFeeStore } from '../application/ports/account-fee-store';
import type { AccountFeeEntry } from '../domain/account-fee';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** Stripe's own bills through the unit of work's transaction. */
export class PrismaAccountFeeStore implements AccountFeeStore {
  constructor(private readonly prisma: PrismaService) {}

  async insert(
    market: MarketContext,
    fees: readonly (AccountFeeEntry & { readonly ourId: string })[],
    at: Temporal.Instant,
  ) {
    if (fees.length === 0) return 0;
    const created = await this.prisma.tx(market).paymentsAccountFee.createMany({
      data: fees.map((fee) => ({
        marketId: market.marketId,
        id: fee.ourId,
        tenantId: market.tenantId,
        kind: fee.kind,
        amountMinor: fee.costMinor,
        taxMinor: fee.taxMinor,
        currency: fee.currency,
        providerBalanceTxnRef: fee.id,
        chargedAt: toDate(fee.createdAt),
        recordedAt: toDate(at),
      })),
      skipDuplicates: true,
    });
    return created.count;
  }

  async readTo(market: MarketContext) {
    const row = await this.prisma
      .tx(market)
      .paymentsAccountFeeRead.findUnique({ where: { marketId: market.marketId } });
    return row === null ? null : Temporal.Instant.fromEpochMilliseconds(row.readTo.getTime());
  }

  async moveReadTo(market: MarketContext, to: Temporal.Instant, at: Temporal.Instant) {
    const tx = this.prisma.tx(market);
    const place = { readTo: toDate(to), updatedAt: toDate(at) };
    const moved = await tx.paymentsAccountFeeRead.updateMany({
      where: { marketId: market.marketId },
      data: place,
    });
    if (moved.count > 0) return;
    await tx.paymentsAccountFeeRead.createMany({
      data: [{ marketId: market.marketId, tenantId: market.tenantId, ...place }],
      skipDuplicates: true,
    });
  }

  async total(
    market: MarketContext,
    currency: string,
    { from, to }: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ) {
    const sum = await this.prisma.tx(market).paymentsAccountFee.aggregate({
      where: {
        marketId: market.marketId,
        currency,
        chargedAt: { gte: toDate(from), lt: toDate(to) },
      },
      _sum: { amountMinor: true },
    });
    return sum._sum.amountMinor ?? 0n;
  }
}
