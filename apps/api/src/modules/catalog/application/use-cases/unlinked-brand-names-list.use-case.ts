import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  heldKeys,
  listPage,
  pageWindow,
  rowActions,
  type ListPagingMode,
  type PermissionProbe,
  type RowActionRule,
} from '../../../../platform/list-query';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_EDIT, CATALOG_BRAND_READ } from '../../contracts/permissions';
import { closedInput, type ValidationFailure } from '../brands/brand-views';
import {
  filterUnlinked,
  foldUnlinkedRows,
  sortUnlinked,
  UNLINKED_FILTER_KEYS,
  UNLINKED_MAX_PAGE,
  UNLINKED_PAGE_DEFAULT,
  UNLINKED_PAGE_MAX,
  UNLINKED_ROWS_MAX,
  UNLINKED_SORTS,
  unlinkedFilterOf,
  type UnlinkedFilter,
  type UnlinkedNameGroup,
} from '../brands/unlinked-names';
import { readCatalogListInput } from '../lists/catalog-list-input';
import type { UnlinkedBrandNamesStore } from '../ports/unlinked-brand-names.store';

/**
 * The row actions (design 5.1): `link` (Link to a brand, also after Create brand…), `ignore` in the
 * Open view and `unignore` in the Ignored view; all decide with `catalog.brand.edit`.
 */
export const UNLINKED_ACTION_RULES: readonly RowActionRule<Pick<UnlinkedNameGroup, 'ignoredAt'>>[] =
  [
    { id: 'link', permission: CATALOG_BRAND_EDIT.key, when: () => true },
    { id: 'ignore', permission: CATALOG_BRAND_EDIT.key, when: (row) => row.ignoredAt === null },
    { id: 'unignore', permission: CATALOG_BRAND_EDIT.key, when: (row) => row.ignoredAt !== null },
  ];

export interface UnlinkedBrandNamesListInput {
  readonly view?: unknown;
  readonly onlyFromSeveralSellers?: unknown;
  readonly q?: unknown;
  readonly sort?: unknown;
  readonly direction?: unknown;
  readonly page?: unknown;
  readonly pageSize?: unknown;
  readonly paging?: unknown;
}

/** The active brand a name is closest to (same name key, or one of its spellings as an alias). */
export interface ClosestBrand {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly logoImageId: string | null;
}

export interface UnlinkedBrandNameItem extends UnlinkedNameGroup {
  readonly closestBrand: ClosestBrand | null;
  /** The row actions the caller may run: link, ignore, unignore. */
  readonly actions: readonly string[];
}

export interface UnlinkedBrandNamesListOutput {
  readonly items: readonly UnlinkedBrandNameItem[];
  readonly total: number | null;
  readonly page: number;
  readonly pageSize: number;
  readonly paging: ListPagingMode;
  readonly hasNext: boolean;
  /** Names in the Open view over all pages, whatever the filter: the count the Brands header shows. */
  readonly openCount: number;
  /** True when the Market has more unlinked texts than one read folds: some names are missing. */
  readonly capped: boolean;
}

export type UnlinkedBrandNamesListFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' } | ValidationFailure;

export interface UnlinkedBrandNamesListDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly unlinkedNames: UnlinkedBrandNamesStore;
  readonly brandEditProbe: PermissionProbe;
}

/** The groups the filter keeps, sorted, from one read of the store (shared with the export). */
export async function readUnlinkedGroups(
  store: UnlinkedBrandNamesStore,
  context: CallContext,
  filter: UnlinkedFilter,
  sort: (typeof UNLINKED_SORTS)[number],
  direction: 'asc' | 'desc',
): Promise<{
  readonly groups: readonly UnlinkedNameGroup[];
  readonly openCount: number;
  readonly capped: boolean;
}> {
  const { market } = context;
  const rows = await store.textRows(market, UNLINKED_ROWS_MAX + 1);
  const capped = rows.length > UNLINKED_ROWS_MAX;
  const ignored = await store.ignored(market);
  const all = foldUnlinkedRows(capped ? rows.slice(0, UNLINKED_ROWS_MAX) : rows, ignored);
  const openCount = all.filter((group) => !ignored.has(group.nameKey)).length;
  const kept = filterUnlinked(all, ignored, filter);
  return { groups: sortUnlinked(kept, sort, direction), openCount, capped };
}

/** The closest brand of each group, as the list and the export show it. */
export async function closestOf(
  store: UnlinkedBrandNamesStore,
  context: CallContext,
  groups: readonly UnlinkedNameGroup[],
): Promise<ReadonlyMap<string, ClosestBrand>> {
  const found = await store.closestBrands(
    context.market,
    groups.map((group) => ({
      nameKey: group.nameKey,
      spellings: group.spellings.map((spelling) => spelling.text),
    })),
  );
  return new Map(
    [...found].map(([key, brand]) => [
      key,
      { id: brand.id, name: brand.name, slug: brand.slug, logoImageId: brand.logoImageId },
    ]),
  );
}

/**
 * `brand.unlinked-names-list` (brands v2 phase 3, the Unlinked names super list): the brand texts
 * of the request's Market's published products that named no brand, one row per near-duplicate
 * key, with their spellings, product and seller counts and the closest active brand. Filters:
 * `view` (`open`, the default, or `ignored`), `q` (a spelling or its key) and the switch
 * `onlyFromSeveralSellers`; sorted by `products` (default, most first), `sellers`, `name` or
 * `spellings`; read by page number with a total or Previous and Next. Rule: the key
 * `catalog.brand.read` and the admin population. One read-only unit.
 */
export class UnlinkedBrandNamesList extends UseCase<
  UnlinkedBrandNamesListInput,
  UnlinkedBrandNamesListOutput,
  UnlinkedBrandNamesListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.unlinked-brand-names-list',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_READ.key] },
  };

  readonly #logger = new Logger('UnlinkedBrandNamesList');

  constructor(
    gate: UseCaseGate,
    private readonly deps: UnlinkedBrandNamesListDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: UnlinkedBrandNamesListInput,
  ): Promise<Result<UnlinkedBrandNamesListOutput, UnlinkedBrandNamesListFailure>> {
    const result = await this.#list(context, input);
    this.#logger.log({
      msg: 'catalog.unlinked-brand-names-list',
      code: result.ok ? 'listed' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #list(
    context: CallContext,
    input: UnlinkedBrandNamesListInput,
  ): Promise<Result<UnlinkedBrandNamesListOutput, UnlinkedBrandNamesListFailure>> {
    if (context.actor.kind !== 'authenticated' || context.actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const body = closedInput(input, [
      ...UNLINKED_FILTER_KEYS,
      'q',
      'sort',
      'direction',
      'page',
      'pageSize',
      'paging',
    ]);
    if (!body.ok) return body;
    const read = readCatalogListInput(body.value, {
      sorts: UNLINKED_SORTS,
      defaultSort: 'products',
      defaultDirection: (sort) => (sort === 'name' ? 'asc' : 'desc'),
      pageDefault: UNLINKED_PAGE_DEFAULT,
      pageMax: UNLINKED_PAGE_MAX,
      maxPage: UNLINKED_MAX_PAGE,
      cursorIdOf: () => null,
    });
    if (!read.ok) return read;
    if (read.value.mode !== 'page') {
      return err({ code: 'validation.failed', fields: [{ path: 'limit', code: 'unknown' }] });
    }
    const filter = unlinkedFilterOf(body.value, read.value.q);
    if (!filter.ok) return filter;
    const { paged } = read.value;
    const { unlinkedNames } = this.deps;
    const unit = await this.deps.unitOfWork.run(
      context.market,
      async () => {
        const found = await readUnlinkedGroups(
          unlinkedNames,
          context,
          filter.value,
          paged.sort,
          paged.direction,
        );
        const window = pageWindow(paged);
        const rows = found.groups.slice(window.offset, window.offset + window.limit);
        const shown = listPage(rows, paged, paged.paging === 'pages' ? found.groups.length : null);
        const closest = await closestOf(unlinkedNames, context, shown.items);
        return ok({ found, shown, closest });
      },
      { readOnly: true },
    );
    if (!unit.ok) return err({ code: 'access.unavailable' });
    const { found, shown, closest } = unit.value;
    const granted = await heldKeys(context, { [CATALOG_BRAND_EDIT.key]: this.deps.brandEditProbe });
    return ok({
      items: shown.items.map((group) => ({
        ...group,
        closestBrand: closest.get(group.nameKey) ?? null,
        actions: rowActions(group, UNLINKED_ACTION_RULES, granted),
      })),
      total: shown.total,
      page: shown.page,
      pageSize: shown.pageSize,
      paging: shown.paging,
      hasNext: shown.hasNext,
      openCount: found.openCount,
      capped: found.capped,
    });
  }
}
