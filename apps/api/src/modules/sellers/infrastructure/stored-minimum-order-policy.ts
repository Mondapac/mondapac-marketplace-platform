import type { Clock, MarketContext } from '@mondapac/shared-kernel';
import { readLimits, StoredLimits, type LimitRepository } from '../../../platform/dated-limits';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { MinimumOrderPolicy } from '../application/ports/minimum-order-policy';
import { MINIMUM_ORDER_LIMITS, type MinimumOrderLimit } from '../domain/minimum-order';

/** The changes of the highest minimum order, in sellers' own two tables. */
export const minimumOrderLimitRepository = (
  prisma: PrismaService,
): LimitRepository<MinimumOrderLimit> =>
  new StoredLimits(
    (market) => ({
      versions: prisma.tx(market).sellerLimitVersion,
      locks: prisma.tx(market).sellerLimitLock,
    }),
    MINIMUM_ORDER_LIMITS,
  );

/** The starting value, from the `sellers` section of the Market file. */
export function minimumOrderMaxOfFile(
  markets: MarketRegistry,
  { marketId }: MarketContext,
): bigint | null {
  const { sellers } = markets.get(marketId);
  return sellers === undefined ? null : BigInt(sellers.minimumOrderMax);
}

/**
 * {@link MinimumOrderPolicy} on the stored changes and the Market's configuration. A Market this
 * Region Stack does not host throws.
 */
export class StoredMinimumOrderPolicy implements MinimumOrderPolicy {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly repository: LimitRepository<MinimumOrderLimit>,
    private readonly unitOfWork: UnitOfWork,
    private readonly clock: Clock,
  ) {}

  currency(market: MarketContext): string | null {
    const config = this.markets.get(market.marketId);
    return config.sellers === undefined ? null : config.defaultCurrency;
  }

  async highest(market: MarketContext): Promise<bigint | null> {
    const amounts = await readLimits(
      {
        repository: this.repository,
        definitions: MINIMUM_ORDER_LIMITS,
        fileAmount: (of) => minimumOrderMaxOfFile(this.markets, of),
        unitOfWork: this.unitOfWork,
        clock: this.clock,
      },
      market,
    );
    return amounts.get('minimum-order-max') ?? null;
  }
}
