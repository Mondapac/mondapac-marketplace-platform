import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  MAX_PAGED_ROWS,
  listPage,
  pageWindow,
  parseListQuery,
  type ListPagingMode,
} from '../../../../platform/list-query';
import { closedInput, invalid } from '../brands/brand-views';
import { attributeIdOf } from '../attributes/attribute-admin-views';
import { CHANGE_PAGE_MAX } from '../attributes/attribute-history-views';

const CHANGE_LIST_PAGE_SIZE = 25;

import {
  type AttributeHistoryDependencies,
  type ChangeRow,
  type AttributeHistoryFailure,
  ACCESS,
  isAdmin,
  FILTER_KEYS,
  filterOf,
  collect,
  nameRows,
} from '../attributes/attribute-history-read';

// ---- 3. the changes of every revision (the Changes view) -----------------------------------

/** The one sort of the Changes list: by revision (newest first by default). */
export const CHANGE_SORTS = ['revision'] as const;

export interface AttributeChangeListOutput {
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
 * `catalog.attribute-change-list`: one row per change across the revisions (the Changes list, a
 * super list). Filters: `group`, `q`, `revision`, `from` and `to` (YYYY-MM-DD, UTC); the list
 * query contract: `sort` (revision), `direction`, `page`, `pageSize` 1 to 200 (default 25) and
 * `paging` (`pages` with a total, `prev-next` without). At most 10,000 changes are read; more
 * are refused whole as `validation.failed` on the filter, never silently cut. Rule
 * `catalog.attribute.view`, admin population.
 */
export class AttributeChangeList extends UseCase<
  Record<string, unknown>,
  AttributeChangeListOutput,
  AttributeHistoryFailure
> {
  static override readonly access: AccessDeclaration = {
    ...ACCESS,
    name: 'catalog.attribute-change-list',
  };
  readonly #logger = new Logger('AttributeChangeList');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AttributeHistoryDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<AttributeChangeListOutput, AttributeHistoryFailure>> {
    const result = await this.#list(context, input);
    this.#logger.log({
      msg: 'catalog.attribute-change-list',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #list(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<AttributeChangeListOutput, AttributeHistoryFailure>> {
    if (!isAdmin(context)) return err({ code: 'access.denied' });
    const body = closedInput(input, [
      'attributeId',
      ...FILTER_KEYS,
      'sort',
      'direction',
      'page',
      'pageSize',
      'paging',
    ]);
    if (!body.ok) return body;
    const id = attributeIdOf(body.value['attributeId']);
    if (id === null) return err({ code: 'attribute.not-found' });
    const filter = filterOf(body.value);
    if (!filter.ok) return filter;
    const query = parseListQuery(body.value, {
      sorts: CHANGE_SORTS,
      defaultSort: 'revision',
      defaultDirection: () => 'desc',
      defaultPageSize: CHANGE_LIST_PAGE_SIZE,
      maxPageSize: CHANGE_PAGE_MAX,
      maxPage: MAX_PAGED_ROWS,
    });
    if (!query.ok) return err(query.error);
    // Page numbers stop at the 10,000th row, whatever the page size.
    if ((query.value.page - 1) * query.value.pageSize >= MAX_PAGED_ROWS) {
      return invalid('page', 'range');
    }
    const collected = await collect(
      this.deps,
      context.market,
      id,
      filter.value,
      null,
      MAX_PAGED_ROWS + 1,
      true,
    );
    if (!collected.ok) return collected;
    if (collected.value === null) return err({ code: 'attribute.not-found' });
    if (collected.value.rows.length > MAX_PAGED_ROWS) {
      // Never a silent cut: the caller narrows the filter.
      return invalid('q', 'too-many');
    }
    const ordered =
      query.value.direction === 'desc' ? collected.value.rows : [...collected.value.rows].reverse();
    const { offset, limit } = pageWindow(query.value);
    const window = ordered.slice(offset, offset + limit);
    const rows = await nameRows(this.deps, context, { rows: window, next: null });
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
