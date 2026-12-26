import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import { StoredLimits } from '../../../platform/dated-limits';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { WalletLimitRepository } from '../application/ports/wallet-limit.repository';
import { WALLET_LIMIT_DEFINITIONS, type WalletLimitSetting } from '../domain/wallet-limits';

/** A start nobody was told of for this long (the worker was down) is old news. */
const NEWS_DAYS = 7;

/** {@link WalletLimitRepository} on `wallet.limit_versions` and `wallet.limit_locks`. */
export class PrismaWalletLimitRepository
  extends StoredLimits<WalletLimitSetting>
  implements WalletLimitRepository
{
  constructor(private readonly prisma: PrismaService) {
    super((market) => {
      const { walletLimitVersion, walletLimitLock } = prisma.tx(market);
      return { versions: walletLimitVersion, locks: walletLimitLock };
    }, WALLET_LIMIT_DEFINITIONS);
  }

  async announce(market: MarketContext, id: Id<'LimitVersion'>, at: Temporal.Instant) {
    const marked = await this.prisma.tx(market).walletLimitVersion.updateMany({
      where: { marketId: market.marketId, id, announcedAt: null },
      data: { announcedAt: new Date(at.epochMilliseconds) },
    });
    return marked.count === 1;
  }

  async unannounced(market: MarketContext, at: Temporal.Instant) {
    const rows = await this.prisma.tx(market).walletLimitVersion.findMany({
      where: {
        marketId: market.marketId,
        cancelledAt: null,
        announcedAt: null,
        startsAt: {
          lte: new Date(at.epochMilliseconds),
          gt: new Date(at.subtract({ hours: NEWS_DAYS * 24 }).epochMilliseconds),
        },
      },
      orderBy: { startsAt: 'asc' },
      select: { id: true, setting: true, startsAt: true, requestedAt: true },
    });
    // One that started at once was told when it was made.
    const waited = rows.filter(({ startsAt, requestedAt }) => startsAt! > requestedAt);
    return waited.map(({ id, setting }) => ({
      id: id as Id<'LimitVersion'>,
      setting: setting as WalletLimitSetting,
    }));
  }
}
