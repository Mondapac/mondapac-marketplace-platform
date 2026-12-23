import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { MENU_LIMITS } from '../../domain/mega-menu';
import type {
  MegaMenuRecord,
  MegaMenuStamp,
  MegaMenuStore,
  MegaMenuVersionRecord,
  NewMegaMenuVersion,
} from '../ports/mega-menu.store';

interface Kept {
  readonly market: string;
  menu: MegaMenuRecord;
  archived: boolean;
  readonly versions: MegaMenuVersionRecord[];
}

/** An in-memory mega menu store for specs, kept per Market like the real tables. */
export class MemoryMegaMenuStore implements MegaMenuStore {
  readonly rows = new Map<string, Kept>();

  private active(market: MarketContext): Kept[] {
    return [...this.rows.values()].filter((row) => row.market === market.marketId && !row.archived);
  }
  private one(market: MarketContext, id: string): Kept | undefined {
    return this.active(market).find((row) => row.menu.id === id);
  }

  list(market: MarketContext) {
    const menus = this.active(market).map((row) => row.menu);
    return Promise.resolve(menus.sort((a, b) => (a.name + a.id < b.name + b.id ? -1 : 1)));
  }
  newestVersions(market: MarketContext, menus: readonly MegaMenuRecord[]) {
    return Promise.resolve(
      new Map(
        menus.map((menu) => [menu.id as string, this.one(market, menu.id)!.versions.at(-1)!]),
      ),
    );
  }
  find(market: MarketContext, id: Id<'StorefrontMegaMenu'>) {
    return Promise.resolve(this.one(market, id)?.menu ?? null);
  }
  findVersion(market: MarketContext, id: Id<'StorefrontMegaMenu'>, version: number) {
    const versions = this.one(market, id)?.versions ?? [];
    return Promise.resolve(versions.find((entry) => entry.version === version) ?? null);
  }
  published(market: MarketContext, id: Id<'StorefrontMegaMenu'>, limit: number) {
    const versions = this.one(market, id)?.versions ?? [];
    return Promise.resolve(
      versions
        .filter((entry) => entry.kind === 'published')
        .reverse()
        .slice(0, limit),
    );
  }
  create(
    market: MarketContext,
    menu: { readonly id: Id<'StorefrontMegaMenu'>; readonly name: string },
    first: NewMegaMenuVersion,
  ): Promise<'created' | 'full' | 'busy'> {
    if (this.active(market).length >= MENU_LIMITS.menus) return Promise.resolve('full');
    this.rows.set(menu.id, {
      market: market.marketId,
      archived: false,
      versions: [first],
      menu: {
        ...menu,
        version: first.version,
        publishedVersion: null,
        createdAt: first.changedAt,
        updatedAt: first.changedAt,
        updatedBy: first.changedBy,
      },
    });
    return Promise.resolve('created');
  }
  append(
    market: MarketContext,
    id: Id<'StorefrontMegaMenu'>,
    expected: number,
    record: NewMegaMenuVersion,
  ): Promise<boolean> {
    const row = this.one(market, id);
    if (row === undefined || row.menu.version !== expected) return Promise.resolve(false);
    row.versions.push(record);
    row.menu = {
      ...row.menu,
      version: record.version,
      publishedVersion: record.kind === 'published' ? record.version : row.menu.publishedVersion,
      updatedAt: record.changedAt,
      updatedBy: record.changedBy,
    };
    return Promise.resolve(true);
  }
  rename(market: MarketContext, id: Id<'StorefrontMegaMenu'>, name: string, stamp: MegaMenuStamp) {
    const row = this.one(market, id);
    if (row !== undefined) {
      row.menu = { ...row.menu, name, updatedAt: stamp.at, updatedBy: stamp.by };
    }
    return Promise.resolve(row !== undefined);
  }
  archive(market: MarketContext, id: Id<'StorefrontMegaMenu'>, expected: number) {
    const row = this.one(market, id);
    if (row === undefined || row.menu.version !== expected) return Promise.resolve(false);
    row.archived = true;
    return Promise.resolve(true);
  }
}
