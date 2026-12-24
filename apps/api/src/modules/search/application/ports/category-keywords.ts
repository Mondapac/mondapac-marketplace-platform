import type { CallContext, Id } from '@mondapac/shared-kernel';

/**
 * The admin's search keywords of the live platform categories, for the index only (panel-site
 * links PR 5): they are matched, never shown or answered. System actor only; `null` when they
 * cannot be read, and the sync then throws.
 */
export interface CategoryKeywordSource {
  keywords(context: CallContext): Promise<ReadonlyMap<Id<'Category'>, readonly string[]> | null>;
}

export const CATEGORY_KEYWORD_SOURCE = Symbol('CATEGORY_KEYWORD_SOURCE');
