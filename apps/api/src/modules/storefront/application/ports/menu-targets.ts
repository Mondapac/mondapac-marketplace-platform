import type { CallContext } from '@mondapac/shared-kernel';
import type { MenuCategory } from '../../domain/link-targets';

/**
 * What a mega menu asks of catalog about the things it links to, always through its facades with
 * the request's `CallContext`, so every answer is of the request's Market. Null when catalog
 * cannot answer: the caller hides what depends on it, never guesses. Asked on every read, so a
 * product or category that goes away leaves the menu without a new menu version.
 */
export interface MenuTargets {
  /** The public category tree, depth first in the admin's order. */
  categories(context: CallContext): Promise<readonly MenuCategory[] | null>;
  /** Which of these products are published; one with nothing on sale still is. A batch read. */
  publishedProducts(
    context: CallContext,
    ids: readonly string[],
  ): Promise<ReadonlySet<string> | null>;
}

export const MENU_TARGETS = Symbol('STOREFRONT_MENU_TARGETS');
