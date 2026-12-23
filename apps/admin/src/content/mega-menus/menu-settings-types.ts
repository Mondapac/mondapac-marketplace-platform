import type { AdminName } from './menu-types.ts';

// The mega menu's switch, its default menu and the menu of a page, as the API answers them
// (storefront, mega menu PR 1.2; docs/modules/storefront/mega-menu.md). All of it acts at once,
// with no draft, and shares one `version`.

export const MENU_SETTINGS_PATH = '/settings/storefront/mega-menu';
export const MENU_SETTINGS_API_PATH = 'storefront/admin/mega-menu-settings';
export const MENU_PAGES_API_PATH = 'storefront/admin/mega-menu-settings/pages';

export type MenuPageKind =
  'site-page' | 'info-page' | 'landing-page' | 'category' | 'seller' | 'brand' | 'group';

export interface MenuSettings {
  readonly enabled: boolean;
  readonly defaultMenu: { readonly id: string; readonly name: string } | null;
  readonly version: number;
  /** Also moves when a page gets another menu, so it is not "the switch was changed". */
  readonly updatedAt: string | null;
  readonly updatedBy: AdminName | null;
  /** The published menus, by name. */
  readonly menus: readonly {
    readonly id: string;
    readonly name: string;
    readonly pageCount: number;
  }[];
  readonly noMenuPageCount: number;
  readonly choices: {
    readonly groups: readonly { readonly ref: string; readonly title: string }[];
    readonly limits: { readonly perMenu: number; readonly changes: number };
  };
}

export type MenuPageStatus = 'live' | 'not-live' | 'missing' | 'unknown';

/** One page or group with a choice of its own. A named target that is absent follows the default. */
export interface MenuPageRow {
  /** `<kind>:<key or id>`. */
  readonly target: string;
  readonly kind: MenuPageKind;
  /** Null: no mega menu. */
  readonly menuId: string | null;
  readonly includeSubcategories: boolean;
  readonly includeProducts: boolean;
  readonly status: MenuPageStatus;
  /** Null for a page that is gone, or a landing page that is not live. */
  readonly title: string | null;
  readonly path: string | null;
}
export interface MenuPages {
  readonly version: number;
  readonly items: readonly MenuPageRow[];
}

/** What a page is given; null: it follows the default menu again. */
export interface MenuPageChange {
  readonly target: string;
  readonly choice: {
    readonly menuId: string | null;
    readonly includeSubcategories?: boolean;
    readonly includeProducts?: boolean;
  } | null;
}

export const keyOf = (target: string): string => target.slice(target.indexOf(':') + 1);
export const kindOf = (target: string): MenuPageKind =>
  target.slice(0, target.indexOf(':')) as MenuPageKind;
