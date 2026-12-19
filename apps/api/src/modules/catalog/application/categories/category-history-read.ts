import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { AccessDeclaration } from '../../../../platform/authz';
import { CATALOG_CATEGORY_TREE_VIEW } from '../../contracts/permissions';
import type { ValidationFailure } from '../brands/brand-views';
import type { HistoryDependencies, HistoryLoader } from '../history/revision-history-read';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type {
  CategoryHistoryReader,
  CategoryHistoryRevisionRecord,
} from '../ports/category-history.reader';
import { TOP_LEVEL, UNKNOWN_CATEGORY, categoryChanges, labelOf } from './category-history-views';

// The revision history of one category (revision history design, phase 2): the revision list,
// the changes of all revisions (the Changes view) and its export. Walking, paging and naming the
// author are the shared ones (history/revision-history-read.ts); this file reads the category's
// revisions and derives what changed between two of them.

export interface CategoryHistoryDependencies extends HistoryDependencies {
  readonly categoryHistoryReader: CategoryHistoryReader;
  readonly policy: CatalogMarketPolicy;
}

export type CategoryHistoryFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'category.not-found' }
  | { readonly code: 'revision.not-found' }
  | ValidationFailure;

/** Every history read: the category tree view key, admin population (checked in the use case). */
export const CATEGORY_HISTORY_ACCESS: AccessDeclaration = {
  name: '',
  rule: { kind: 'permissions', allOf: [CATALOG_CATEGORY_TREE_VIEW.key] },
};

/**
 * The category's revisions and what changed in each. Parents and a merge target are named by
 * their current name in the Market's default locale, read once per batch.
 */
export function categoryLoader(
  deps: CategoryHistoryDependencies,
  market: MarketContext,
  id: Id<'Category'>,
): HistoryLoader<CategoryHistoryRevisionRecord> {
  return async (below, count) => {
    const facts = await deps.categoryHistoryReader.facts(market, id);
    if (facts === null) return null;
    const revisions = await deps.categoryHistoryReader.revisionsBelow(market, id, below, count);
    const named = [
      ...revisions.flatMap((revision) => (revision.parentId === null ? [] : [revision.parentId])),
      ...(facts.mergedIntoId === null ? [] : [facts.mergedIntoId]),
    ];
    const labels = await deps.categoryHistoryReader.labelsOf(market, named);
    const locale = deps.policy.locales(market).default;
    const label = (other: string | null): string => {
      if (other === null) return TOP_LEVEL;
      const record = labels.get(other);
      return record === undefined ? UNKNOWN_CATEGORY : labelOf(record, locale);
    };
    return {
      revisions,
      diff: (previous, revision) => categoryChanges(previous, revision, { facts, label }),
    };
  };
}
