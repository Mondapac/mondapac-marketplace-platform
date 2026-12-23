import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SiteMenu, SiteMenuDocument } from '../../domain/site-menu';

/** `draft`: a saved change buyers do not see yet; `published`: a version buyers see. */
export type SiteMenuVersionKind = 'draft' | 'published';

/** One stored version of one of a Market's two site menus. */
export interface SiteMenuVersionRecord {
  readonly version: number;
  readonly kind: SiteMenuVersionKind;
  /** Null when the stored JSON no longer passes the checks: never served. */
  readonly document: SiteMenuDocument | null;
  /** The published version a restore copied into this draft; null otherwise. */
  readonly restoredFrom: number | null;
  readonly changedAt: Temporal.Instant;
  readonly changedBy: Id<'Account'>;
}

export type NewSiteMenuVersion = Omit<SiteMenuVersionRecord, 'document'> & {
  readonly document: SiteMenuDocument;
};

/**
 * The history of the left menu and of the Browse menu of one Market
 * (`storefront.site_menu_versions`, insert-only). Of each menu the newest row is the working copy
 * and the newest `published` row is what buyers see. Every method runs inside the caller's unit
 * of work and is scoped by the Market.
 */
export interface SiteMenuStore {
  /** The newest version, or null before the menu's first change in the new editor. */
  latest(market: MarketContext, menu: SiteMenu): Promise<SiteMenuVersionRecord | null>;

  /** The newest published versions, newest first, at most `limit`. */
  published(
    market: MarketContext,
    menu: SiteMenu,
    limit: number,
  ): Promise<readonly SiteMenuVersionRecord[]>;

  /** One version, or null. */
  find(
    market: MarketContext,
    menu: SiteMenu,
    version: number,
  ): Promise<SiteMenuVersionRecord | null>;

  /** Appends a version; false when that version already exists (a concurrent change). */
  append(market: MarketContext, menu: SiteMenu, record: NewSiteMenuVersion): Promise<boolean>;
}

export const SITE_MENU_STORE = Symbol('STOREFRONT_SITE_MENU_STORE');
/** The menus whose writes are open ({@link OPEN_SITE_MENUS}), a port so that specs can open them. */
export const SITE_MENUS_OPEN = Symbol('STOREFRONT_SITE_MENUS_OPEN');
