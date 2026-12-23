import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  SearchSettingsRecord,
  SearchSettingsStore,
} from '../application/ports/search-settings.store';
import { readStoredSearchSettings } from '../domain/search-settings';

/**
 * {@link SearchSettingsStore} on `storefront.search_settings_versions` (migration
 * `20261223190000_storefront_search_settings`). Every statement goes through
 * `PrismaService.tx(market)` with `marketId` at the top level of `where`; rows are inserted once.
 */
export class PrismaSearchSettingsStore implements SearchSettingsStore {
  constructor(private readonly prisma: PrismaService) {}

  async latest(market: MarketContext): Promise<SearchSettingsRecord | null> {
    const row = await this.prisma.tx(market).storefrontSearchSettingsVersion.findFirst({
      where: { marketId: market.marketId },
      orderBy: { version: 'desc' },
    });
    if (row === null) return null;
    return {
      version: row.version,
      settings: readStoredSearchSettings(row.document),
      changedAt: Temporal.Instant.fromEpochMilliseconds(row.changedAt.getTime()),
    };
  }

  async append(
    market: MarketContext,
    record: Parameters<SearchSettingsStore['append']>[1],
  ): Promise<boolean> {
    const created = await this.prisma.tx(market).storefrontSearchSettingsVersion.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          version: record.version,
          document: record.settings as unknown as object,
          changedAt: new Date(record.changedAt.epochMilliseconds),
          changedBy: record.changedBy,
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }
}
