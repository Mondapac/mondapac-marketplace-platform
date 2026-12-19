import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  heldKeys,
  listPage,
  parseNamedInstantRange,
  pageWindow,
  rowActions,
  type ListPagingMode,
  type PermissionProbe,
  type RowActionRule,
} from '../../../../platform/list-query';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  CATALOG_BUSINESS_ACTIVITY_EDIT,
  CATALOG_BUSINESS_ACTIVITY_READ,
} from '../../contracts/permissions';
import type { BusinessActivityState } from '../../domain/business-activity';
import {
  ACTIVITY_PAGE_DEFAULT,
  ACTIVITY_PAGE_MAX,
  activityIdOf,
  adminAccountOf,
  closedInput,
  invalid,
  statusOf,
  viewOf,
  type BusinessActivityView,
  type ValidationFailure,
} from '../business-activities/business-activity-views';
import { readCatalogListInput } from '../lists/catalog-list-input';
import {
  ACTIVITY_SORTS,
  type BusinessActivityPageFilter,
  type BusinessActivityReader,
} from '../ports/business-activity.reader';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { CategoryTreeReader } from '../ports/category-tree.reader';
import type { ActivitySellerUsage, SellerActivityReader } from '../ports/seller-activity.reader';
import { categoryIdsAtOrBelow } from '../business-activities/allowed-category-ids';
import {
  CategoryTreeUnavailableError,
  MAX_TREE_NODES,
  liveCategoryTree,
  type StoredCategoryNode,
} from '../../domain/category-tree';

/** The highest page number: 100 pages of 100 stay within the paged rows cap. */
export const ACTIVITY_MAX_PAGE = 100;

/**
 * What each row action needs (the plan's table, row 9): every action needs
 * `catalog.business-activity.edit`. An active activity can be deactivated, an inactive one can be
 * activated or deleted (only an inactive activity is deleted).
 */
export const ACTIVITY_ACTION_RULES: readonly RowActionRule<
  Pick<BusinessActivityState, 'status'>
>[] = [
  { id: 'edit', permission: CATALOG_BUSINESS_ACTIVITY_EDIT.key },
  {
    id: 'deactivate',
    permission: CATALOG_BUSINESS_ACTIVITY_EDIT.key,
    when: (row) => row.status === 'active',
  },
  {
    id: 'activate',
    permission: CATALOG_BUSINESS_ACTIVITY_EDIT.key,
    when: (row) => row.status === 'inactive',
  },
  {
    id: 'delete',
    permission: CATALOG_BUSINESS_ACTIVITY_EDIT.key,
    when: (row) => row.status === 'inactive',
  },
];

/** The most activities read at once when the order or a filter needs the seller counts. */
export const ACTIVITY_ALL_CAP = 500;
/** The most ids one call to the sellers facade takes. */
const USAGE_BATCH = 200;

export interface BusinessActivityListInput {
  readonly status?: unknown;
  /** Only activities linking this category directly. */
  readonly categoryId?: unknown;
  /** Only activities that link no category. */
  readonly onlyWithoutCategories?: unknown;
  /** Only activities no seller carries. */
  readonly onlyUnused?: unknown;
  /** The search text; `search` is the older name of it. */
  readonly q?: unknown;
  readonly search?: unknown;
  /** Created at or after this ISO 8601 instant (inclusive). */
  readonly createdFrom?: unknown;
  /** Created before this ISO 8601 instant (exclusive). */
  readonly createdTo?: unknown;
  readonly afterId?: unknown;
  readonly limit?: unknown;
  readonly sort?: unknown;
  readonly direction?: unknown;
  readonly page?: unknown;
  readonly pageSize?: unknown;
  readonly paging?: unknown;
}

export interface BusinessActivityListItem extends BusinessActivityView {
  /** The row actions of the Actions menu the caller may run: edit, deactivate, activate, delete. */
  readonly actions: readonly string[];
  /** The linked categories with their names, in link order; a name is null when unreadable. */
  readonly categories: readonly { readonly id: string; readonly name: string | null }[];
  /** Sellers carrying the activity; null when `sellers` could not answer. */
  readonly sellerCount: number | null;
  /** Sellers with this activity as their main one; null as `sellerCount`. */
  readonly mainSellerCount: number | null;
  /** Published products inside the linked categories; null when the tree could not be read. */
  readonly productCount: number | null;
}

export interface BusinessActivityListOutput {
  readonly items: readonly BusinessActivityListItem[];
  /** The `afterId` of the next page of the cursor read; null on the last page and on a page read. */
  readonly nextAfterId: string | null;
  /** Activities matching over all pages; null in `prev-next` mode and on a cursor read. */
  readonly total: number | null;
  readonly page: number;
  readonly pageSize: number;
  readonly paging: ListPagingMode;
  readonly hasNext: boolean;
  /** The Market's locales: the language dropdown of the form offers the supported ones. */
  readonly locales: { readonly default: string; readonly supported: readonly string[] };
}

export type BusinessActivityListFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' } | ValidationFailure;

export interface BusinessActivityListDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly activityReader: BusinessActivityReader;
  readonly policy: CatalogMarketPolicy;
  readonly activityEditProbe: PermissionProbe;
  readonly treeReader: CategoryTreeReader;
  readonly sellerActivities: SellerActivityReader;
}

/**
 * `business-activity.list` (catalog business-activity package, super list 9): the activities of
 * the Market for the admin panel and its searchable pickers; `status` filters and `q` (older name
 * `search`) matches a name in any locale or the code. Read by page number (or Previous and Next)
 * with a sort, or by cursor as the older panel does. Rule: the key
 * `catalog.business-activity.read` and the admin population. One read-only unit.
 */
export class BusinessActivityList extends UseCase<
  BusinessActivityListInput,
  BusinessActivityListOutput,
  BusinessActivityListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.business-activity-list',
    rule: { kind: 'permissions', allOf: [CATALOG_BUSINESS_ACTIVITY_READ.key] },
  };

  readonly #logger = new Logger('BusinessActivityList');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BusinessActivityListDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BusinessActivityListInput,
  ): Promise<Result<BusinessActivityListOutput, BusinessActivityListFailure>> {
    const result = await this.#list(context, input);
    this.#logger.log({
      msg: 'catalog.business-activity-list',
      code: result.ok ? 'listed' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #list(
    context: CallContext,
    input: BusinessActivityListInput,
  ): Promise<Result<BusinessActivityListOutput, BusinessActivityListFailure>> {
    if (adminAccountOf(context) === null) return err({ code: 'access.denied' });
    const body = closedInput(input, [
      'status',
      'categoryId',
      'onlyWithoutCategories',
      'onlyUnused',
      'createdFrom',
      'createdTo',
      'q',
      'search',
      'afterId',
      'limit',
      'sort',
      'direction',
      'page',
      'pageSize',
      'paging',
    ]);
    if (!body.ok) return body;
    let status = null;
    if (body.value['status'] !== undefined && body.value['status'] !== null) {
      const parsed = statusOf(body.value['status'], 'status');
      if (!parsed.ok) return parsed;
      status = parsed.value;
    }
    let categoryId: Id<'Category'> | null = null;
    const rawCategory = body.value['categoryId'];
    if (rawCategory !== undefined && rawCategory !== null && rawCategory !== '') {
      const parsed = typeof rawCategory === 'string' ? parseId<'Category'>(rawCategory) : null;
      if (parsed === null || !parsed.ok) return invalid('categoryId', 'format');
      categoryId = parsed.value;
    }
    const onlyWithoutCategories = flagOf(body.value['onlyWithoutCategories']);
    if (onlyWithoutCategories === 'invalid') return invalid('onlyWithoutCategories', 'type');
    const onlyUnused = flagOf(body.value['onlyUnused']);
    if (onlyUnused === 'invalid') return invalid('onlyUnused', 'type');
    const created = parseNamedInstantRange(body.value, 'createdFrom', 'createdTo');
    if (!created.ok) return created;
    const read = readCatalogListInput(body.value, {
      sorts: ACTIVITY_SORTS,
      defaultSort: 'code',
      defaultDirection: (sort) => (sort === 'code' ? 'asc' : 'desc'),
      pageDefault: ACTIVITY_PAGE_DEFAULT,
      pageMax: ACTIVITY_PAGE_MAX,
      maxPage: ACTIVITY_MAX_PAGE,
      cursorIdOf: (value) => {
        const parsed = activityIdOf(value, 'afterId');
        return parsed.ok ? parsed.value : null;
      },
    });
    if (!read.ok) return read;
    const { market } = context;
    const filter: BusinessActivityPageFilter = {
      status,
      search: read.value.q,
      createdFrom: created.value.from,
      createdTo: created.value.to,
      categoryId,
      onlyWithoutCategories,
    };
    const reader = this.deps.activityReader;

    // The order by sellers and the "unused" filter need the seller counts of every candidate, which
    // `sellers` owns: they are read here, outside any unit (the facade opens its own), then the
    // candidates are filtered, ordered and cut to the page in memory. Activities are few.
    const needsUsage =
      read.value.mode === 'page' && (read.value.paged.sort === 'sellers' || onlyUnused);
    if (read.value.mode === 'cursor' && onlyUnused) return invalid('onlyUnused', 'cursor');

    const first = await this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<FirstRead, never>> => {
        const tree = await this.#tree(market);
        if (read.value.mode === 'cursor') {
          const found = await reader.list(market, {
            ...filter,
            afterId: read.value.afterId as Id<'BusinessActivity'> | null,
            limit: read.value.limit,
          });
          return ok({
            tree,
            rows: found.items,
            nextAfterId: found.nextAfterId,
            total: null,
            page: 1,
            pageSize: read.value.limit,
            paging: 'prev-next',
            hasNext: found.nextAfterId !== null,
            all: false,
          });
        }
        const paged = read.value.paged;
        if (needsUsage) {
          const rows = await reader.page(market, {
            ...filter,
            sort: 'code',
            direction: 'asc',
            offset: 0,
            limit: ACTIVITY_ALL_CAP,
          });
          return ok({
            tree,
            rows,
            nextAfterId: null,
            total: rows.length,
            page: paged.page,
            pageSize: paged.pageSize,
            paging: paged.paging,
            hasNext: false,
            all: true,
          });
        }
        const window = pageWindow(paged);
        const total = paged.paging === 'pages' ? await reader.count(market, filter) : null;
        const rows =
          total !== null && window.offset >= total
            ? []
            : await reader.page(market, {
                ...filter,
                sort: paged.sort,
                direction: paged.direction,
                offset: window.offset,
                limit: window.limit,
              });
        const shown = listPage(rows, paged, total);
        return ok({
          tree,
          rows: shown.items,
          // The current panel pages by cursor: on its order (the default sort, ascending) the page
          // read names the cursor of the next page too.
          nextAfterId:
            shown.hasNext && paged.sort === 'code' && paged.direction === 'asc'
              ? (shown.items[shown.items.length - 1]?.id ?? null)
              : null,
          total: shown.total,
          page: shown.page,
          pageSize: shown.pageSize,
          paging: shown.paging,
          hasNext: shown.hasNext,
          all: false,
        });
      },
      { readOnly: true },
    );
    if (!first.ok) return err({ code: 'access.unavailable' });
    let { rows } = first.value;
    const { tree, all, ...rest } = first.value;

    const usage = await this.#usage(context, rows);
    let { total, hasNext } = rest;
    if (all && read.value.mode === 'page') {
      const paged = read.value.paged;
      let candidates = rows;
      // Without seller counts the "unused" filter keeps every row rather than hiding them all.
      if (onlyUnused && usage !== null) {
        candidates = rows.filter((state) => (usage.get(state.id)?.sellerCount ?? 0) === 0);
      }
      if (paged.sort === 'sellers') {
        const sign = paged.direction === 'asc' ? 1 : -1;
        const count = (id: string): number =>
          usage?.get(id as Id<'BusinessActivity'>)?.sellerCount ?? 0;
        candidates = [...candidates].sort(
          (a, b) => sign * (count(a.id) - count(b.id)) || (a.code < b.code ? -1 : 1),
        );
      }
      total = paged.paging === 'pages' ? candidates.length : null;
      const window = pageWindow(paged);
      const slice = candidates.slice(window.offset, window.offset + window.limit);
      const shown = listPage(slice, paged, total);
      rows = shown.items;
      hasNext = shown.hasNext;
      rest.page = shown.page;
    }

    const productCounts = await this.#productCounts(market, tree, rows);
    const granted = await heldKeys(context, {
      [CATALOG_BUSINESS_ACTIVITY_EDIT.key]: this.deps.activityEditProbe,
    });
    const locales = this.deps.policy.locales(market);
    return ok({
      items: rows.map((state) => {
        const counts = usage?.get(state.id) ?? null;
        return {
          ...viewOf(state),
          actions: rowActions(state, ACTIVITY_ACTION_RULES, granted),
          categories: state.categoryIds.map((id) => ({ id, name: tree?.names.get(id) ?? null })),
          sellerCount: counts?.sellerCount ?? null,
          mainSellerCount: counts?.mainSellerCount ?? null,
          productCount: productCounts.get(state.id) ?? null,
        };
      }),
      nextAfterId: all ? null : rest.nextAfterId,
      total,
      page: rest.page,
      pageSize: rest.pageSize,
      paging: rest.paging,
      hasNext,
      locales: { default: locales.default, supported: [...locales.supported] },
    });
  }

  /** The live tree of the Market (names by id and the nodes), or null when it cannot be built. */
  async #tree(market: MarketContext): Promise<TreeRead | null> {
    try {
      const nodes = await this.deps.treeReader.nodes(market, MAX_TREE_NODES + 1);
      const live = liveCategoryTree(nodes, this.deps.policy.locales(market).default);
      return { nodes, names: new Map(live.map((category) => [category.id, category.name])) };
    } catch (error) {
      if (error instanceof CategoryTreeUnavailableError) return null;
      throw error;
    }
  }

  /** The seller counts of these activities, or null when `sellers` could not answer. */
  async #usage(
    context: CallContext,
    rows: readonly BusinessActivityState[],
  ): Promise<ReadonlyMap<Id<'BusinessActivity'>, ActivitySellerUsage> | null> {
    if (rows.length === 0) return new Map();
    const merged = new Map<Id<'BusinessActivity'>, ActivitySellerUsage>();
    // The facade takes at most 200 ids at a time.
    for (let start = 0; start < rows.length; start += USAGE_BATCH) {
      const answer = await this.deps.sellerActivities.usageOf(
        context,
        rows.slice(start, start + USAGE_BATCH).map((row) => row.id),
      );
      if (!answer.ok) return null;
      for (const [id, counts] of answer.value) merged.set(id, counts);
    }
    return merged;
  }

  /** Published products inside the linked categories of each row; absent when not countable. */
  async #productCounts(
    market: MarketContext,
    tree: TreeRead | null,
    rows: readonly BusinessActivityState[],
  ): Promise<ReadonlyMap<Id<'BusinessActivity'>, number>> {
    const counts = new Map<Id<'BusinessActivity'>, number>();
    if (tree === null || rows.length === 0) return counts;
    const unit = await this.deps.unitOfWork.run(
      market,
      async () => {
        for (const state of rows) {
          const scope = categoryIdsAtOrBelow(tree.nodes, state.categoryIds);
          counts.set(
            state.id,
            await this.deps.activityReader.publishedProductCount(market, [...scope]),
          );
        }
        return ok(undefined);
      },
      { readOnly: true },
    );
    return unit.ok ? counts : new Map();
  }
}

interface TreeRead {
  readonly nodes: readonly StoredCategoryNode[];
  readonly names: ReadonlyMap<Id<'Category'>, string>;
}

interface FirstRead {
  readonly tree: TreeRead | null;
  readonly rows: readonly BusinessActivityState[];
  readonly nextAfterId: string | null;
  readonly total: number | null;
  readonly page: number;
  readonly pageSize: number;
  readonly paging: ListPagingMode;
  readonly hasNext: boolean;
  /** True when `rows` holds every candidate and the page is cut in memory. */
  readonly all: boolean;
}

/** A true/false flag as a query may carry it: absent is false; anything else is invalid. */
function flagOf(raw: unknown): boolean | 'invalid' {
  if (raw === undefined || raw === null || raw === '' || raw === false || raw === 'false') {
    return false;
  }
  return raw === true || raw === 'true' ? true : 'invalid';
}
