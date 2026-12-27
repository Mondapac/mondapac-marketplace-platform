import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CreditSettlementRecord,
  CreditSettlementRepository,
} from '../application/ports/credit-settlement.repository';
import type { RefundOutcome } from '../domain/credit-settlement';

/** {@link CreditSettlementRepository} on `wallet.credit_settlements`, scoped by `marketId`. */
export class PrismaCreditSettlementRepository implements CreditSettlementRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findByKey(
    market: MarketContext,
    idempotencyKey: string,
  ): Promise<CreditSettlementRecord | null> {
    const row = await this.prisma.tx(market).walletCreditSettlement.findFirst({
      where: { marketId: market.marketId, idempotencyKey },
    });
    return row === null
      ? null
      : {
          id: row.id as Id<'WalletCreditSettlement'>,
          walletAccountId: row.walletAccountId as Id<'WalletAccount'>,
          customerAccountId: row.customerAccountId as Id<'Account'>,
          currency: row.currency,
          promoMinor: row.promoMinor,
          refundMinor: row.refundMinor,
          refundOutcome: row.refundOutcome as RefundOutcome | null,
          paymentReference: row.paymentReference,
          ticketRef: row.ticketRef,
          settledBy: row.settledByAccountId as Id<'Account'>,
          settledAt: Temporal.Instant.fromEpochMilliseconds(row.settledAt.getTime()),
          idempotencyKey: row.idempotencyKey,
          fingerprint: row.fingerprint,
        };
  }

  async add(market: MarketContext, settlement: CreditSettlementRecord): Promise<void> {
    const { settledBy, settledAt, ...columns } = settlement;
    await this.prisma.tx(market).walletCreditSettlement.create({
      data: {
        ...columns,
        marketId: market.marketId,
        tenantId: market.tenantId,
        settledByAccountId: settledBy,
        settledAt: new Date(settledAt.epochMilliseconds),
      },
    });
  }
}
