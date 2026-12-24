import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  PopupSettingsRecord,
  PopupSettingsStore,
} from '../application/ports/popup-settings.store';

/**
 * {@link PopupSettingsStore} on `storefront.popup_settings_versions` (migration
 * `20261224093000_storefront_popup_settings`). Every statement goes through
 * `PrismaService.tx(market)` with `marketId` at the top level of `where`; rows are inserted once.
 */
export class PrismaPopupSettingsStore implements PopupSettingsStore {
  constructor(private readonly prisma: PrismaService) {}

  async latest(market: MarketContext): Promise<PopupSettingsRecord | null> {
    const row = await this.prisma.tx(market).storefrontPopupSettingsVersion.findFirst({
      where: { marketId: market.marketId },
      orderBy: { version: 'desc' },
    });
    if (row === null) return null;
    return {
      version: row.version,
      settings: {
        enabled: row.enabled,
        restDays: row.restDays,
        holdWithCart: row.holdWithCart,
      },
      changedAt: Temporal.Instant.fromEpochMilliseconds(row.changedAt.getTime()),
    };
  }

  async append(
    market: MarketContext,
    record: Parameters<PopupSettingsStore['append']>[1],
  ): Promise<boolean> {
    const created = await this.prisma.tx(market).storefrontPopupSettingsVersion.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          version: record.version,
          enabled: record.settings.enabled,
          restDays: record.settings.restDays,
          holdWithCart: record.settings.holdWithCart,
          changedAt: new Date(record.changedAt.epochMilliseconds),
          changedBy: record.changedBy,
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }
}
