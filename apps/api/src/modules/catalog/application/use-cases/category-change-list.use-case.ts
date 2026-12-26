import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  listPage,
  pageWindow,
  parseListQuery,
  type ListPagingMode,
} from '../../../../platform/list-query';
import { closedInput, invalid } from '../brands/brand-views';
import { categoryIdOf } from '../categories/category-admin-views';
import {
  CATEGORY_HISTORY_ACCESS,
  categoryLoader,
  type CategoryHistoryDependencies,
  type CategoryHistoryFailure,
} from '../categories/category-history-read';
import {
  FILTER_KEYS,
  collect,
  filterOf,
  isAdmin,
  nameRows,
  type ChangeRow,
} from '../history/revision-history-read';
import {
  CHANGE_LIST_MAX_ROWS,
  CHANGE_LIST_PAGE_SIZE,
  CHANGE_PAGE_MAX,
  CHANGE_SORTS,
} from '../history/revision-history-views';

export interface CategoryChangeListOutput {
  /** The page's changes, in revision order (newest first unless `direction=asc`). */
  readonly items: readonly ChangeRow[];
  /** Changes matching over all pages; null in `prev-next` mode. */
  readonly total: number | null;
  readonly page: number;
  readonly pageSize: number;
  readonly paging: ListPagingMode;
  readonly hasNext: boolean;
}

/**
 * `catalog.category-change-list`: one row per change across the revisions of a category (the Changes list, a
 * super list). Filters: `group`, `q`, `revision`, `from` and `to` (YYYY-MM-DD, UTC); the list
 * query contract: `sort` (revision), `direction`, `page`, `pageSize` 1 to 200 (default 25) and
 * `paging` (`pages` with a total, `prev-next` without). At most 10,000 changes are read; more
 * are refused whole as `validation.failed` on the filter, never silently cut. Rule
 * `catalog.category-tree.view`, admin population.
 */
export class CategoryChangeList extends UseCase<
  Record<string, unknown>,
  CategoryChangeListOutput,
  CategoryHistoryFailure
> {
  static override readonly access: AccessDeclaration = {
    ...CATEGORY_HISTORY_ACCESS,
    name: 'catalog.category-change-list',
  };
  readonly #logger = new Logger('CategoryChangeList');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CategoryHistoryDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<CategoryChangeListOutput, CategoryHistoryFailure>> {
    const result = await this.#list(context, input);
    this.#logger.log({
      msg: 'catalog.category-change-list',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #list(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<CategoryChangeListOutput, CategoryHistoryFailure>> {
    if (!isAdmin(context)) return err({ code: 'access.denied' });
    const body = closedInput(input, [
      'categoryId',
      ...FILTER_KEYS,
      'sort',
      'direction',
      'page',
      'pageSize',
      'paging',
    ]);
    if (!body.ok) return body;
    const id = categoryIdOf(body.value['categoryId']);
    if (!id.ok) return id;
    const filter = filterOf(body.value);
    if (!filter.ok) return filter;
    const query = parseListQuery(body.value, {
      sorts: CHANGE_SORTS,
      defaultSort: 'revision',
      defaultDirection: () => 'desc',
      defaultPageSize: CHANGE_LIST_PAGE_SIZE,
      maxPageSize: CHANGE_PAGE_MAX,
      maxPage: CHANGE_LIST_MAX_ROWS,
    });
    if (!query.ok) return err(query.error);
    // Page numbers stop at the 10,000th row, whatever the page size.
    if ((query.value.page - 1) * query.value.pageSize >= CHANGE_LIST_MAX_ROWS) {
      return invalid('page', 'range');
    }
    const collected = await collect(
      this.deps.unitOfWork,
      context.market,
      categoryLoader(this.deps, context.market, id.value),
      filter.value,
      null,
      CHANGE_LIST_MAX_ROWS + 1,
      true,
    );
    if (!collected.ok) return collected;
    if (collected.value === null) return err({ code: 'category.not-found' });
    if (collected.value.rows.length > CHANGE_LIST_MAX_ROWS) {
      // Never a silent cut: the caller narrows the filter.
      return invalid('q', 'too-many');
    }
    const ordered =
      query.value.direction === 'desc' ? collected.value.rows : [...collected.value.rows].reverse();
    const { offset, limit } = pageWindow(query.value);
    const window = ordered.slice(offset, offset + limit);
    const rows = await nameRows(this.deps.actors, context, { rows: window, next: null });
    if (!rows.ok) return rows;
    const answer = listPage(rows.value, query.value, ordered.length);
    return ok({
      items: answer.items,
      total: answer.total,
      page: answer.page,
      pageSize: answer.pageSize,
      paging: answer.paging,
      hasNext: answer.hasNext,
    });
  }
}
