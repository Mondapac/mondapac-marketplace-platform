import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { MenuPageAssignment, MenuPageTarget } from '../../domain/mega-menu-pages';
import type { MegaMenuStamp } from './mega-menu.store';

/** The switch and the default menu of one Market. */
export interface MegaMenuSettingsRecord {
  readonly enabled: boolean;
  /** Always a published menu that is not archived. */
  readonly defaultMenuId: Id<'StorefrontMegaMenu'> | null;
  /** Moves with every change of the settings and of any page's menu; 1 before the first. */
  readonly version: number;
  readonly updatedAt: Temporal.Instant | null;
  readonly updatedBy: Id<'Account'> | null;
}

/** Off, with no default menu: a Market where nothing was changed yet. */
export const NO_MENU_SETTINGS: MegaMenuSettingsRecord = {
  enabled: false,
  defaultMenuId: null,
  version: 1,
  updatedAt: null,
  updatedBy: null,
};

/** Which assignments a read asks for: of one menu (null: "No mega menu"), or of these targets. */
export type MenuPageFilter =
  { readonly menuId: string | null } | { readonly targets: readonly MenuPageTarget[] };

/**
 * The mega menu settings and page assignments of one Market (`storefront.mega_menu_settings`,
 * `mega_menu_assignments`). Every method runs inside the caller's unit of work. A unit that writes
 * here, or archives a menu, takes {@link lock} first and menu rows after it, so a menu is never
 * archived while it becomes the default or is given a page.
 */
export interface MegaMenuSettingsStore {
  find(market: MarketContext): Promise<MegaMenuSettingsRecord>;
  /** Holds the settings until the unit ends, and answers them as they are then. */
  lock(market: MarketContext): Promise<MegaMenuSettingsRecord>;
  /** Under {@link lock}: writes the switch and the default menu and moves to the next version. */
  save(
    market: MarketContext,
    locked: MegaMenuSettingsRecord,
    next: Pick<MegaMenuSettingsRecord, 'enabled' | 'defaultMenuId'>,
    stamp: MegaMenuStamp,
  ): Promise<void>;

  /** By target kind and key. */
  assignments(
    market: MarketContext,
    filter: MenuPageFilter,
  ): Promise<readonly MenuPageAssignment[]>;
  /** How many targets each menu is given; the key null is "No mega menu". */
  assignmentCounts(market: MarketContext): Promise<ReadonlyMap<string | null, number>>;
  /** Under {@link lock}: `targets` lose what they had, then `next` is written. */
  replaceAssignments(
    market: MarketContext,
    targets: readonly MenuPageTarget[],
    next: readonly MenuPageAssignment[],
    stamp: MegaMenuStamp,
  ): Promise<void>;
}

export const MEGA_MENU_SETTINGS_STORE = Symbol('STOREFRONT_MEGA_MENU_SETTINGS_STORE');
