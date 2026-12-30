import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { FixedTextFlag, FixedTextFlagRepository } from '../application/ports/fixed-text-flags';

/** {@link FixedTextFlagRepository} on `languages.fixed_text_flags`, scoped by `marketId` in every `where`. */
export class PrismaFixedTextFlagRepository implements FixedTextFlagRepository {
  constructor(private readonly prisma: PrismaService) {}

  list(market: MarketContext, language: string): Promise<readonly FixedTextFlag[]> {
    return this.prisma.tx(market).languagesFixedTextFlag.findMany({
      where: { marketId: market.marketId, language },
      orderBy: { ref: 'asc' },
      select: { ref: true, textHash: true },
    });
  }

  async put(
    market: MarketContext,
    language: string,
    flags: readonly FixedTextFlag[],
    at: Temporal.Instant,
  ): Promise<void> {
    if (flags.length === 0) return;
    const refs = flags.map(({ ref }) => ref);
    await this.remove(market, language, refs);
    await this.prisma.tx(market).languagesFixedTextFlag.createMany({
      data: flags.map(({ ref, textHash }) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        language,
        ref,
        textHash,
        flaggedAt: new Date(at.epochMilliseconds),
      })),
      // Another call flagged the same name meanwhile.
      skipDuplicates: true,
    });
  }

  async remove(market: MarketContext, language: string, refs: readonly string[]): Promise<void> {
    await this.prisma.tx(market).languagesFixedTextFlag.deleteMany({
      where: { marketId: market.marketId, language, ref: { in: [...refs] } },
    });
  }
}
