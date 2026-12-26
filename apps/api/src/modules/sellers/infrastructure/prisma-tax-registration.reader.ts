import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  TaxPeriodInForce,
  TaxRegistrationReader,
} from '../application/ports/tax-registration.reader';

/**
 * {@link TaxRegistrationReader} on `sellers.tax_registration_periods`: one statement over the index
 * (market_id, seller_id, valid_from). A period holds from `valid_from` until just before `valid_to`.
 */
export class PrismaTaxRegistrationReader implements TaxRegistrationReader {
  constructor(private readonly prisma: PrismaService) {}

  async inForceAt(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
    at: Temporal.Instant,
  ): Promise<ReadonlyMap<Id<'Seller'>, TaxPeriodInForce>> {
    const instant = new Date(at.epochMilliseconds);
    const rows = await this.prisma.tx(market).sellersTaxRegistrationPeriod.findMany({
      where: {
        marketId: market.marketId,
        sellerId: { in: [...sellerIds] },
        validFrom: { lte: instant },
        // A corrected period stays in the table and no longer counts (ADR-0073 decision 2.7).
        replacedAt: null,
        OR: [{ validTo: null }, { validTo: { gt: instant } }],
      },
      select: { id: true, sellerId: true, registeredForIndirectTax: true },
    });
    const found = new Map<Id<'Seller'>, TaxPeriodInForce>();
    for (const row of rows) {
      const sellerId = row.sellerId as Id<'Seller'>;
      // The database forbids overlapping periods; two in force are a fault, never a choice.
      if (found.has(sellerId)) throw new Error('two tax registration periods are in force');
      found.set(sellerId, {
        periodId: row.id as Id<'TaxRegistrationPeriod'>,
        registered: row.registeredForIndirectTax,
      });
    }
    return found;
  }
}
