import type { AdminName, LinkStatus, MenuTarget } from '../mega-menus/menu-types.ts';

// The two fixed menus of the buyer site as the API answers them (storefront, Menus PR 2.1;
// docs/modules/storefront/site-menus.md). A document holds ids and the admin's own words only:
// names and whether a target is live are read beside it (use-site-menu-facts.ts).

export const SITE_MENUS_PATH = '/content/menus';
export const LEFT_MENU_PATH = '/content/menus/left';
export const BROWSE_MENU_PATH = '/content/menus/browse';
export const SITE_MENUS_API_PATH = 'storefront/admin/site-menus';
export const siteMenuApiPath = (menu: SiteMenu): string => `${SITE_MENUS_API_PATH}/${menu}`;

/** The keys of the older Menus form, so nobody gains or loses access. */
export const SITE_MENU_READ_PERMISSION = 'storefront.page.read';
export const SITE_MENU_EDIT_PERMISSION = 'storefront.navigation.edit';
export const SITE_MENU_PUBLISH_PERMISSION = 'storefront.navigation.approve';
/** The line at the top that links to CMS › Mega menus shows only to who may open it. */
export const MEGA_MENU_READ_PERMISSION = 'storefront.mega-menu.read';

export type SiteMenu = 'left' | 'browse';
export type SiteMenuStatus = 'default' | 'draft' | 'published' | 'changed';

/** `label` null: the live name of the page, category or product, in the buyer's language. */
export interface SiteMenuLink {
  readonly id: string;
  readonly label: string | null;
  readonly icon: string | null;
  readonly target: MenuTarget;
  /** Off: kept in the menu, never shown to buyers. */
  readonly shown: boolean;
}

export interface LeftMenuDocument {
  readonly items: readonly SiteMenuLink[];
  /** How many items stand above the "Show more" line; null: no line. */
  readonly showMoreAfter: number | null;
}

/** One category of the Browse menu; its subcategories come with it on the site. */
export interface BrowseCategory {
  readonly id: string;
  readonly categoryId: string;
  /** Null: the category's own name, in the buyer's language. */
  readonly label: string | null;
  /** Off: kept in the menu, never shown to buyers. */
  readonly shown: boolean;
}

export interface BrowseMenuDocument {
  readonly shortcuts: readonly SiteMenuLink[];
  readonly categories: {
    /** On: every top category, kept up to date; `items` waits unused. */
    readonly automatic: boolean;
    readonly items: readonly BrowseCategory[];
  };
}

export type SiteMenuDocument = LeftMenuDocument | BrowseMenuDocument;

export interface SiteMenuLimits {
  readonly leftItems: number;
  readonly shortcuts: number;
  readonly categories: number;
  readonly label: number;
  readonly documentBytes: number;
}

export interface SiteMenuChanges {
  readonly added: number;
  readonly removed: number;
  readonly changed: number;
  readonly reordered: boolean;
  readonly settings: boolean;
}

export interface SiteMenuVersion {
  readonly version: number;
  readonly publishedAt: string;
  readonly publishedBy: AdminName | null;
  readonly restoredFrom: number | null;
  readonly changes: SiteMenuChanges;
}

/** One menu with its draft (`GET storefront/admin/site-menus/:menu`; every write answers it). */
export interface SiteMenuView<D extends SiteMenuDocument> {
  readonly open: boolean;
  readonly status: SiteMenuStatus;
  /** Send it back as `expectedVersion`; 0 before the first change. */
  readonly version: number;
  readonly hasDraftChanges: boolean;
  readonly draft: {
    readonly document: D;
    readonly changedAt: string | null;
    readonly changedBy: AdminName | null;
  };
  readonly published: {
    readonly version: number;
    readonly document: D;
    readonly publishedAt: string;
  } | null;
  /** By entry id, of the saved draft. */
  readonly linkStatus: Readonly<Record<string, LinkStatus>>;
  readonly blockedFields: readonly string[];
  readonly versions: readonly SiteMenuVersion[];
  /** What "Reset to default" puts in the draft. */
  readonly defaults: D;
  readonly choices: { readonly limits: SiteMenuLimits };
}

export interface LeftMenuView extends SiteMenuView<LeftMenuDocument> {
  readonly menu: 'left';
}

export interface BrowseMenuView extends SiteMenuView<BrowseMenuDocument> {
  readonly menu: 'browse';
}

export interface SiteMenuRow {
  readonly menu: SiteMenu;
  readonly status: SiteMenuStatus;
  readonly version: number;
  /** Left menu items, or Browse shortcuts; categories null when automatic (or for the left menu). */
  readonly counts: { readonly links: number; readonly categories: number | null };
  readonly updatedAt: string | null;
  readonly updatedBy: AdminName | null;
  /** Its editor is the new one; false: the older Menus form. */
  readonly open: boolean;
}

export interface SiteMenuList {
  readonly items: readonly SiteMenuRow[];
}

export interface SiteMenuGates {
  readonly canEdit: boolean;
  readonly canPublish: boolean;
}
export const siteMenuGatesOf = (permissionKeys: readonly string[]): SiteMenuGates => ({
  canEdit: permissionKeys.includes(SITE_MENU_EDIT_PERMISSION),
  canPublish: permissionKeys.includes(SITE_MENU_PUBLISH_PERMISSION),
});
