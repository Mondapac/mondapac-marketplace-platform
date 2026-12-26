import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { TransferPermitStore } from '../application/ports/transfer-permit-store';
import type { TransferPermit, TransferPermitReason } from '../domain/transfer-permit';

/** `payments.transfer_permits` through the unit of work's transaction. */
export class PrismaTransferPermitStore implements TransferPermitStore {
  constructor(private readonly prisma: PrismaService) {}

  async newestOf(market: MarketContext, instructionKey: string): Promise<TransferPermit | null> {
    const row = await this.prisma.tx(market).paymentsTransferPermit.findFirst({
      where: { marketId: market.marketId, instructionKey },
      orderBy: [{ grantedAt: 'desc' }, { id: 'desc' }],
    });
    if (row === null) return null;
    return {
      id: row.id,
      instructionKey: row.instructionKey,
      sellerId: row.sellerId,
      amountMinor: row.amountMinor,
      currency: row.currency,
      limitMinor: row.limitMinor,
      // The CHECK keeps this to the known values.
      reason: row.reasonCode as TransferPermitReason,
      accountRef: row.accountRef,
      externalAccountHmac: row.externalAccountHmac,
      grantedBy: row.grantedBy,
      grantedAt: Temporal.Instant.fromEpochMilliseconds(row.grantedAt.getTime()),
    };
  }

  async insert(market: MarketContext, permit: TransferPermit): Promise<void> {
    await this.prisma.tx(market).paymentsTransferPermit.create({
      data: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        id: permit.id,
        instructionKey: permit.instructionKey,
        sellerId: permit.sellerId,
        amountMinor: permit.amountMinor,
        currency: permit.currency,
        limitMinor: permit.limitMinor,
        reasonCode: permit.reason,
        accountRef: permit.accountRef,
        externalAccountHmac: permit.externalAccountHmac,
        grantedBy: permit.grantedBy,
        grantedAt: new Date(permit.grantedAt.epochMilliseconds),
      },
      select: { id: true },
    });
  }
}
