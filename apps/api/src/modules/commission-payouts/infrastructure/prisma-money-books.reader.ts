import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { BookPage, MoneyBooksReader } from '../application/ports/money-books';
import type { FoundDifference } from '../domain/money-check';

const BEFORE_ALL = '00000000-0000-0000-0000-000000000000';

const side = (amountMinor: bigint, currency: string) => ({ amountMinor, currency, state: null });

/** {@link MoneyBooksReader} on two named statements, each one snapshot of what it compares. */
export class PrismaMoneyBooksReader implements MoneyBooksReader {
  constructor(private readonly prisma: PrismaService) {}

  async payouts(
    market: MarketContext,
    after: string | null,
    page: number,
    limit: number,
  ): Promise<BookPage> {
    const rows = await this.prisma.namedQuery(market, 'commission-payouts.payout-book-faults', {
      after: after ?? BEFORE_ALL,
      page,
      limit,
    });
    return {
      read: rows[0]?.read ?? 0,
      last: rows[0]?.lastId ?? null,
      differences: rows.flatMap(({ fault }): FoundDifference[] =>
        fault === null
          ? []
          : [
              {
                check: 'seller-ledger',
                kind: fault.kind,
                subjectType: fault.kind === 'order-paid' ? 'seller-order' : 'payout',
                subjectRef: fault.subjectId,
                providerRef: null,
                sellerIds: [fault.sellerId as Id<'Seller'>],
                orderId: null,
                ours: side(fault.expected, fault.currency),
                stripe: side(fault.actual, fault.currency),
              },
            ],
      ),
    };
  }

  async rewards(
    market: MarketContext,
    after: string | null,
    page: number,
    limit: number,
  ): Promise<BookPage> {
    const rows = await this.prisma.namedQuery(market, 'commission-payouts.reward-book-faults', {
      after: after ?? BEFORE_ALL,
      page,
      limit,
    });
    return {
      read: rows[0]?.read ?? 0,
      last: rows[0]?.lastId ?? null,
      differences: rows.flatMap(({ fault }): FoundDifference[] =>
        fault === null
          ? []
          : [
              {
                check: 'commission-rewards',
                kind: 'reward-entries',
                subjectType: 'commission-reward',
                subjectRef: fault.rewardId,
                providerRef: null,
                sellerIds: [fault.sellerId as Id<'Seller'>],
                orderId: null,
                ours: side(fault.taken, fault.currency),
                stripe: side(fault.entries, fault.currency),
              },
            ],
      ),
    };
  }
}
