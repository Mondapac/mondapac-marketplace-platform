import type { CallContext } from '@mondapac/shared-kernel';
import type { MenuCategory } from '../../domain/link-targets';

export interface MenuSeller {
  readonly name: string;
  readonly slug: string | null;
}

export interface MenuBrand {
  readonly name: string;
  readonly slug: string;
}

/**
 * What a mega menu asks of catalog and sellers about the things it links to and the pages it is
 * given to, always through their facades with
 * the request's `CallContext`, so every answer is of the request's Market. Null when the owner
 * cannot answer: the caller hides what depends on it, never guesses. Asked on every read, so a
 * product or category that goes away leaves the menu without a new menu version.
 */
export interface MenuTargets {
  /**
   * The public category tree, depth first in the admin's order; with a `language`, a category that
   * has a name in it is named in it.
   */
  categories(context: CallContext, language?: string): Promise<readonly MenuCategory[] | null>;
  /** Which of these products are published; one with nothing on sale still is. A batch read. */
  publishedProducts(
    context: CallContext,
    ids: readonly string[],
  ): Promise<ReadonlySet<string> | null>;
  /**
   * These sellers as an admin may name them; `slug` is null while the store is not open to buyers.
   * An id with no seller in the Market is absent. A batch read.
   */
  sellers(
    context: CallContext,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, MenuSeller> | null>;
  /** The active brands among these, with or without products on sale. A batch read. */
  brands(
    context: CallContext,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, MenuBrand> | null>;
}

export const MENU_TARGETS = Symbol('STOREFRONT_MENU_TARGETS');
