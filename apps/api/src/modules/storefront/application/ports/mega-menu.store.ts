import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { MenuDocument } from '../../domain/mega-menu';

export type MegaMenuVersionKind = 'draft' | 'published';

/** One menu of a Market that is not archived. */
export interface MegaMenuRecord {
  readonly id: Id<'StorefrontMegaMenu'>;
  readonly name: string;
  /** The newest version: the working copy. */
  readonly version: number;
  /** The newest published version, what buyers see; null before the first publish. */
  readonly publishedVersion: number | null;
  readonly createdAt: Temporal.Instant;
  /** The last save, publish, restore or rename. */
  readonly updatedAt: Temporal.Instant;
  readonly updatedBy: Id<'Account'>;
}

/** One stored version of a menu's document. */
export interface MegaMenuVersionRecord {
  readonly version: number;
  readonly kind: MegaMenuVersionKind;
  /** Null when the stored JSON no longer passes the checks: never served. */
  readonly document: MenuDocument | null;
  /** The published version a restore copied into this draft; null otherwise. */
  readonly restoredFrom: number | null;
  readonly changedAt: Temporal.Instant;
  readonly changedBy: Id<'Account'>;
}

export type NewMegaMenuVersion = Omit<MegaMenuVersionRecord, 'document'> & {
  readonly document: MenuDocument;
};

export interface MegaMenuStamp {
  readonly at: Temporal.Instant;
  readonly by: Id<'Account'>;
}

/**
 * The mega menus of one Market (`storefront.mega_menus`, `mega_menu_versions`). Every method runs
 * inside the caller's unit of work and is scoped by the Market; an archived menu is never found.
 *
 * Lock order for every unit that touches more than one of them: the Market's mega menu settings
 * row (PR 1.2) first, then menu rows in id order. Archiving the default menu and making a menu the
 * default therefore never wait on each other in a circle.
 */
export interface MegaMenuStore {
  /** By name, then id; at most the Market's limit. */
  list(market: MarketContext): Promise<readonly MegaMenuRecord[]>;
  /** The newest version of each of these menus. */
  newestVersions(
    market: MarketContext,
    menus: readonly MegaMenuRecord[],
  ): Promise<ReadonlyMap<string, MegaMenuVersionRecord>>;
  find(market: MarketContext, id: Id<'StorefrontMegaMenu'>): Promise<MegaMenuRecord | null>;
  findVersion(
    market: MarketContext,
    id: Id<'StorefrontMegaMenu'>,
    version: number,
  ): Promise<MegaMenuVersionRecord | null>;
  /** The newest published versions, newest first, at most `limit`. */
  published(
    market: MarketContext,
    id: Id<'StorefrontMegaMenu'>,
    limit: number,
  ): Promise<readonly MegaMenuVersionRecord[]>;

  /**
   * Adds a menu with its first version. `full`: the Market has its most menus; `busy`: another
   * admin added one at the same moment.
   */
  create(
    market: MarketContext,
    menu: { readonly id: Id<'StorefrontMegaMenu'>; readonly name: string },
    first: NewMegaMenuVersion,
  ): Promise<'created' | 'full' | 'busy'>;

  /**
   * Appends `record` as the version after `expected` and makes it the newest; a published one is
   * what buyers see. False when the menu is archived or no longer at `expected`: the caller
   * refuses, which rolls its unit back.
   */
  append(
    market: MarketContext,
    id: Id<'StorefrontMegaMenu'>,
    expected: number,
    record: NewMegaMenuVersion,
  ): Promise<boolean>;

  /** False when the menu is not found. */
  rename(
    market: MarketContext,
    id: Id<'StorefrontMegaMenu'>,
    name: string,
    stamp: MegaMenuStamp,
  ): Promise<boolean>;

  /** False when the menu is archived already or no longer at `expected`. */
  archive(
    market: MarketContext,
    id: Id<'StorefrontMegaMenu'>,
    expected: number,
    stamp: MegaMenuStamp,
  ): Promise<boolean>;
}

export const MEGA_MENU_STORE = Symbol('STOREFRONT_MEGA_MENU_STORE');
