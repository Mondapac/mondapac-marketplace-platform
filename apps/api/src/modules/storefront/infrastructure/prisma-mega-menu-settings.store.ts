import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  NO_MENU_SETTINGS,
  type MegaMenuSettingsRecord,
  type MegaMenuSettingsStore,
  type MenuPageFilter,
} from '../application/ports/mega-menu-settings.store';
import type { MegaMenuStamp } from '../application/ports/mega-menu.store';
import type { MenuPageAssignment, MenuPageKind, MenuPageTarget } from '../domain/mega-menu-pages';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

const targetsWhere = (targets: readonly MenuPageTarget[]) =>
  targets.map(({ kind, key }) => ({ targetKind: kind, targetKey: key }));

/**
 * {@link MegaMenuSettingsStore} on `storefront.mega_menu_settings` and `mega_menu_assignments`
 * (migration `20261223170000_storefront_mega_menu_settings`).
 */
export class PrismaMegaMenuSettingsStore implements MegaMenuSettingsStore {
  constructor(private readonly prisma: PrismaService) {}

  async find(market: MarketContext): Promise<MegaMenuSettingsRecord> {
    const row = await this.prisma.tx(market).storefrontMegaMenuSettings.findFirst({
      where: { marketId: market.marketId },
    });
    if (row === null) return NO_MENU_SETTINGS;
    return {
      enabled: row.enabled,
      defaultMenuId: row.defaultMenuId as Id<'StorefrontMegaMenu'> | null,
      version: row.version,
      updatedAt:
        row.updatedAt === null
          ? null
          : Temporal.Instant.fromEpochMilliseconds(row.updatedAt.getTime()),
      updatedBy: row.updatedBy as Id<'Account'> | null,
    };
  }

  async lock(market: MarketContext): Promise<MegaMenuSettingsRecord> {
    const tx = this.prisma.tx(market);
    // An update that adds nothing takes the row lock until the unit ends (the guarded client sends
    // no raw SQL); the read after it sees what was committed before the lock was granted.
    const hold = () =>
      tx.storefrontMegaMenuSettings.updateMany({
        where: { marketId: market.marketId },
        data: { version: { increment: 0 } },
      });
    if ((await hold()).count === 0) {
      // The first change of the Market: of two at once, the later waits here, then for the row.
      await tx.storefrontMegaMenuSettings.createMany({
        data: [
          {
            marketId: market.marketId,
            tenantId: market.tenantId,
            enabled: NO_MENU_SETTINGS.enabled,
            defaultMenuId: null,
            version: NO_MENU_SETTINGS.version,
            updatedAt: null,
            updatedBy: null,
          },
        ],
        skipDuplicates: true,
      });
      await hold();
    }
    return this.find(market);
  }

  async save(
    market: MarketContext,
    locked: MegaMenuSettingsRecord,
    next: Pick<MegaMenuSettingsRecord, 'enabled' | 'defaultMenuId'>,
    stamp: MegaMenuStamp,
  ): Promise<void> {
    const saved = await this.prisma.tx(market).storefrontMegaMenuSettings.updateMany({
      where: { marketId: market.marketId, version: locked.version },
      data: {
        enabled: next.enabled,
        defaultMenuId: next.defaultMenuId,
        version: locked.version + 1,
        updatedAt: toDate(stamp.at),
        updatedBy: stamp.by,
      },
    });
    // Impossible under the lock; a caller that skipped it must not overwrite another change.
    if (saved.count !== 1) throw new Error('storefront.mega-menu-settings-not-locked');
  }

  async assignments(
    market: MarketContext,
    filter: MenuPageFilter,
  ): Promise<readonly MenuPageAssignment[]> {
    if ('targets' in filter && filter.targets.length === 0) return [];
    const rows = await this.prisma.tx(market).storefrontMegaMenuAssignment.findMany({
      where: {
        marketId: market.marketId,
        ...('targets' in filter ? { OR: targetsWhere(filter.targets) } : { menuId: filter.menuId }),
      },
      orderBy: [{ targetKind: 'asc' }, { targetKey: 'asc' }],
    });
    return rows.map((row) => ({
      target: { kind: row.targetKind as MenuPageKind, key: row.targetKey },
      menuId: row.menuId,
      includeSubcategories: row.includeSubcategories,
      includeProducts: row.includeProducts,
    }));
  }

  async assignmentCounts(market: MarketContext): Promise<ReadonlyMap<string | null, number>> {
    const groups = await this.prisma.tx(market).storefrontMegaMenuAssignment.groupBy({
      by: ['menuId'],
      where: { marketId: market.marketId },
      _count: { _all: true },
    });
    return new Map(groups.map((group) => [group.menuId, group._count._all]));
  }

  async replaceAssignments(
    market: MarketContext,
    targets: readonly MenuPageTarget[],
    next: readonly MenuPageAssignment[],
    stamp: MegaMenuStamp,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    if (targets.length > 0) {
      await tx.storefrontMegaMenuAssignment.deleteMany({
        where: { marketId: market.marketId, OR: targetsWhere(targets) },
      });
    }
    if (next.length > 0) {
      await tx.storefrontMegaMenuAssignment.createMany({
        data: next.map(({ target, menuId, includeSubcategories, includeProducts }) => ({
          marketId: market.marketId,
          targetKind: target.kind,
          targetKey: target.key,
          tenantId: market.tenantId,
          menuId,
          includeSubcategories,
          includeProducts,
          changedAt: toDate(stamp.at),
          changedBy: stamp.by,
        })),
      });
    }
  }
}
