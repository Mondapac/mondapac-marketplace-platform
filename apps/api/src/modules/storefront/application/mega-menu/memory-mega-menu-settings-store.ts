import type { MarketContext } from '@mondapac/shared-kernel';
import {
  menuPageRef,
  type MenuPageAssignment,
  type MenuPageTarget,
} from '../../domain/mega-menu-pages';
import {
  NO_MENU_SETTINGS,
  type MegaMenuSettingsRecord,
  type MegaMenuSettingsStore,
  type MenuPageFilter,
} from '../ports/mega-menu-settings.store';
import type { MegaMenuStamp } from '../ports/mega-menu.store';

/** An in-memory settings store for specs, kept per Market like the real tables. */
export class MemoryMegaMenuSettingsStore implements MegaMenuSettingsStore {
  readonly settings = new Map<string, MegaMenuSettingsRecord>();
  readonly pages = new Map<string, Map<string, MenuPageAssignment>>();

  private of(market: MarketContext): Map<string, MenuPageAssignment> {
    const rows = this.pages.get(market.marketId) ?? new Map<string, MenuPageAssignment>();
    this.pages.set(market.marketId, rows);
    return rows;
  }

  find(market: MarketContext) {
    return Promise.resolve(this.settings.get(market.marketId) ?? NO_MENU_SETTINGS);
  }
  lock(market: MarketContext) {
    return this.find(market);
  }
  save(
    market: MarketContext,
    locked: MegaMenuSettingsRecord,
    next: Pick<MegaMenuSettingsRecord, 'enabled' | 'defaultMenuId'>,
    stamp: MegaMenuStamp,
  ) {
    this.settings.set(market.marketId, {
      enabled: next.enabled,
      defaultMenuId: next.defaultMenuId,
      version: locked.version + 1,
      updatedAt: stamp.at,
      updatedBy: stamp.by,
    });
    return Promise.resolve();
  }
  assignments(market: MarketContext, filter: MenuPageFilter) {
    const refs = 'targets' in filter ? new Set(filter.targets.map(menuPageRef)) : null;
    const rows = [...this.of(market).entries()].sort(([a], [b]) => (a < b ? -1 : 1));
    return Promise.resolve(
      rows.flatMap(([ref, row]) =>
        ('targets' in filter ? refs!.has(ref) : row.menuId === filter.menuId) ? [row] : [],
      ),
    );
  }
  assignmentCounts(market: MarketContext) {
    const counts = new Map<string | null, number>();
    for (const { menuId } of this.of(market).values()) {
      counts.set(menuId, (counts.get(menuId) ?? 0) + 1);
    }
    return Promise.resolve(counts);
  }
  replaceAssignments(
    market: MarketContext,
    targets: readonly MenuPageTarget[],
    next: readonly MenuPageAssignment[],
  ) {
    const rows = this.of(market);
    for (const target of targets) rows.delete(menuPageRef(target));
    for (const row of next) rows.set(menuPageRef(row.target), row);
    return Promise.resolve();
  }
}
