import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { type AccessDeclaration } from '../../../../platform/authz';
import type { ChangeActorSource } from '../../../../platform/audit/change-trail';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_ATTRIBUTE_VIEW } from '../../contracts/permissions';
import type { ValidationFailure } from '../brands/brand-views';
import { changesBetween } from './attribute-admin-views';
import { wordChange } from './attribute-history-views';
import * as history from '../history/revision-history-read';
import type {
  AttributeAdminReader,
  AttributeRevisionRecord,
} from '../ports/attribute-admin.reader';

// The revision history of one attribute (revision history design, phase 1): the revision list,
// the changes of one revision, the changes of all revisions (the Changes view) and its export.
// The walking, paging and naming are the shared ones (history/revision-history-read.ts); this
// file gives them the attribute's revisions and how two of them differ.

export {
  FILTER_KEYS,
  boolOf,
  cursorOf,
  dayOf,
  filterOf,
  groupOf,
  intOf,
  isAdmin,
  limitOf,
  searchOf,
  type ChangeFilter,
  type ChangeRow,
  type RevisionAuthor,
  type RevisionItem,
} from '../history/revision-history-read';

export interface AttributeHistoryDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly attributeAdminReader: AttributeAdminReader;
  readonly actors: ChangeActorSource;
}

export type AttributeHistoryFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'attribute.not-found' }
  | { readonly code: 'revision.not-found' }
  | ValidationFailure;

export const ACCESS: AccessDeclaration = {
  name: '',
  rule: { kind: 'permissions', allOf: [CATALOG_ATTRIBUTE_VIEW.key] },
};

export type Walked = history.Walked<AttributeRevisionRecord>;
export type Collected = history.Collected<AttributeRevisionRecord>;

/** The attribute's revisions and their field-by-field changes, worded. */
export function attributeLoader(
  deps: AttributeHistoryDependencies,
  market: MarketContext,
  id: Id<'AttributeDefinition'>,
): history.HistoryLoader<AttributeRevisionRecord> {
  return async (below, count) => {
    const definition = await deps.attributeAdminReader.definition(market, id);
    if (definition === null) return null;
    const revisions = await deps.attributeAdminReader.revisionsBelow(market, id, below, count);
    return {
      revisions,
      diff: (previous, revision) =>
        previous === undefined ? [] : changesBetween(previous, revision).map(wordChange),
    };
  };
}

/**
 * Up to `count` revisions older than `below`, newest first, each with its changes; `more` says an
 * older one exists. One read-only unit; `null` when the attribute is not in the Market.
 */
export function walk(
  deps: AttributeHistoryDependencies,
  market: MarketContext,
  id: Id<'AttributeDefinition'>,
  below: number | null,
  count: number,
): ReturnType<typeof history.walk<AttributeRevisionRecord>> {
  return history.walk(deps.unitOfWork, market, attributeLoader(deps, market, id), below, count);
}

export function authorsOf(
  deps: AttributeHistoryDependencies,
  context: CallContext,
  revisions: readonly AttributeRevisionRecord[],
): ReturnType<typeof history.authorsOf<AttributeRevisionRecord>> {
  return history.authorsOf(deps.actors, context, revisions);
}

export const sourceOf = history.sourceOf;
export const itemOf = history.itemOf<AttributeRevisionRecord>;

export function collect(
  deps: AttributeHistoryDependencies,
  market: MarketContext,
  id: Id<'AttributeDefinition'>,
  filter: history.ChangeFilter,
  cursor: { revisionNo: number; offset: number } | null,
  want: number,
  unbounded = false,
): ReturnType<typeof history.collect<AttributeRevisionRecord>> {
  return history.collect(
    deps.unitOfWork,
    market,
    attributeLoader(deps, market, id),
    filter,
    cursor,
    want,
    unbounded,
  );
}

export function nameRows(
  deps: AttributeHistoryDependencies,
  context: CallContext,
  collected: Collected,
): Promise<Result<readonly history.ChangeRow[], { code: 'access.unavailable' }>> {
  return history.nameRows(deps.actors, context, collected);
}
