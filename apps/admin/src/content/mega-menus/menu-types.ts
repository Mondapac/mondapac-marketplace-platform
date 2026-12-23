// The mega menus of the buyer site as the API answers them (storefront, mega menu PR 1.1;
// docs/modules/storefront/mega-menu.md). The document holds ids and the admin's own words only:
// names and whether a target is live are read beside it (use-menu-facts.ts).

export const MENUS_PATH = '/content/mega-menus';
export const MENUS_API_PATH = 'storefront/admin/mega-menus';
export const menuApiPath = (id: string): string => `storefront/admin/mega-menus/${id}`;

export const MENU_READ_PERMISSION = 'storefront.mega-menu.read';
export const MENU_EDIT_PERMISSION = 'storefront.mega-menu.edit';
export const MENU_PUBLISH_PERMISSION = 'storefront.mega-menu.publish';
/** The slide image library's own key: a picture of a menu is uploaded there. */
export const PICTURE_UPLOAD_PERMISSION = 'storefront.slide.edit';

export type PageTargetKind = 'site-page' | 'info-page' | 'landing-page';
export type MenuTarget =
  | { readonly kind: 'site-page' | 'info-page'; readonly key: string }
  | { readonly kind: 'landing-page' | 'category' | 'product'; readonly id: string }
  | { readonly kind: 'path'; readonly path: string; readonly newTab: boolean }
  | { readonly kind: 'external'; readonly url: string; readonly newTab: boolean };

/** What an admin chooses between; a page and a custom link are more than one target kind. */
export const ITEM_TYPES = ['page', 'category', 'product', 'custom-link'] as const;
export type MenuItemType = (typeof ITEM_TYPES)[number];

/** `label` null: the live name of the page, category or product. */
export interface MenuLink {
  readonly id: string;
  readonly label: string | null;
  readonly target: MenuTarget;
}
export interface MenuImage {
  readonly ref: string;
  readonly alt: string;
}
export interface MenuTile extends MenuLink {
  readonly image: MenuImage | null;
}
export interface CategoryColumn {
  readonly id: string;
  readonly kind: 'category';
  readonly title: string | null;
  readonly categoryId: string;
  readonly limit: number;
}
export interface LinksColumn {
  readonly id: string;
  readonly kind: 'links';
  readonly title: string;
  readonly links: readonly MenuLink[];
}
export type MenuColumn = CategoryColumn | LinksColumn;
export interface MenuBanner {
  readonly id: string;
  readonly image: MenuImage;
  readonly title: string;
  readonly text: string | null;
  readonly linkLabel: string;
  readonly target: MenuTarget;
}
export type MenuPanel =
  | { readonly kind: 'columns'; readonly columns: readonly MenuColumn[] }
  | {
      readonly kind: 'columns-banner';
      readonly columns: readonly MenuColumn[];
      readonly banner: MenuBanner | null;
    }
  | { readonly kind: 'tiles'; readonly tiles: readonly MenuTile[] }
  | { readonly kind: 'list'; readonly links: readonly MenuLink[] };
export type MenuPanelKind = MenuPanel['kind'];

/** One item of the bar: a plain link, or a panel whose "See all" is `target`. */
export interface MenuBarItem {
  readonly id: string;
  readonly label: string | null;
  readonly shown: boolean;
  readonly target: MenuTarget | null;
  readonly panel: MenuPanel | null;
}
export interface MenuDocument {
  readonly items: readonly MenuBarItem[];
}

export interface MenuLimits {
  readonly menus: number;
  readonly name: number;
  readonly versions: number;
  readonly items: number;
  readonly itemLabel: number;
  readonly columns: number;
  readonly columnsWithBanner: number;
  readonly columnTitle: number;
  readonly linksPerColumn: number;
  readonly linkLabel: number;
  readonly minTiles: number;
  readonly tiles: number;
  readonly listLinks: number;
  readonly links: number;
  readonly bannerTitle: number;
  readonly bannerText: number;
  readonly bannerLinkLabel: number;
  readonly imageAlt: number;
  readonly externalUrl: number;
}

export type LinkStatus =
  'live' | 'page-not-live' | 'category-hidden' | 'product-not-live' | 'unknown';
export type MenuStatus = 'draft' | 'published' | 'changed';
export interface AdminName {
  readonly displayName: string;
}
export interface PlaceProblem {
  readonly path: string;
  readonly code: string;
}

export interface MenuVersion {
  readonly version: number;
  readonly publishedAt: string;
  readonly publishedBy: AdminName | null;
  readonly restoredFrom: number | null;
  readonly changes: {
    readonly added: number;
    readonly removed: number;
    readonly changed: number;
    readonly reordered: boolean;
  };
}

/** One menu with its draft (`GET storefront/admin/mega-menus/:id`; every write answers it too). */
export interface MenuView {
  readonly id: string;
  readonly name: string;
  readonly status: MenuStatus;
  readonly version: number;
  readonly hasDraftChanges: boolean;
  readonly draft: {
    readonly document: MenuDocument;
    readonly changedAt: string;
    readonly changedBy: AdminName | null;
  };
  readonly published: {
    readonly version: number;
    readonly document: MenuDocument;
    readonly publishedAt: string;
  } | null;
  /** By entry id, of the saved draft. */
  readonly linkStatus: Readonly<Record<string, LinkStatus>>;
  /** What the saved draft still lacks before a publish. */
  readonly missing: readonly PlaceProblem[];
  readonly blockedFields: readonly string[];
  readonly versions: readonly MenuVersion[];
  readonly choices: { readonly limits: MenuLimits };
}

export interface MenuRow {
  readonly id: string;
  readonly name: string;
  readonly status: MenuStatus;
  readonly version: number;
  readonly publishedVersion: number | null;
  readonly itemCount: number;
  readonly isDefault: boolean;
  /** The pages and groups it was given; those that follow the default menu are not counted. */
  readonly pageCount: number;
  readonly updatedAt: string;
  readonly updatedBy: AdminName | null;
}
export interface MenuList {
  readonly items: readonly MenuRow[];
  /** The switch, and the version a change of the switch, the default or a page sends. */
  readonly settings: { readonly enabled: boolean; readonly version: number };
  readonly limits: { readonly menus: number };
}

export interface MenuGates {
  readonly canEdit: boolean;
  readonly canPublish: boolean;
  readonly canUpload: boolean;
}
export const menuGatesOf = (permissionKeys: readonly string[]): MenuGates => ({
  canEdit: permissionKeys.includes(MENU_EDIT_PERMISSION),
  canPublish: permissionKeys.includes(MENU_PUBLISH_PERMISSION),
  canUpload: permissionKeys.includes(PICTURE_UPLOAD_PERMISSION),
});
