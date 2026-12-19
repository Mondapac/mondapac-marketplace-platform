import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { closedInput } from '../brands/brand-views';
import { categoryIdOf } from '../categories/category-admin-views';
import {
  CATEGORY_HISTORY_ACCESS,
  categoryLoader,
  type CategoryHistoryDependencies,
  type CategoryHistoryFailure,
} from '../categories/category-history-read';
import {
  afterOf,
  boolOf,
  isAdmin,
  limitOf,
  revisionPage,
  type RevisionItem,
} from '../history/revision-history-read';
import { REVISION_PAGE_DEFAULT, REVISION_PAGE_MAX } from '../history/revision-history-views';

export interface CategoryRevisionListOutput {
  /** Newest first. */
  readonly items: readonly RevisionItem[];
  /** The `after` of the next page (a revision number), or null on the last page. */
  readonly next: number | null;
}

/**
 * `catalog.category-revision-list`: the revisions of one category, newest first, each with who,
 * when, its source, a summary of counts per group and whether it is a bulk change. Keyset paged
 * by `after` (the revision number the last page ended on), `limit` 1 to 50 (default 20);
 * `bulkOnly` keeps only bulk changes. No cap: the History tab reads on as the admin asks. Rule
 * `catalog.category-tree.view`, admin population.
 */
export class CategoryRevisionList extends UseCase<
  Record<string, unknown>,
  CategoryRevisionListOutput,
  CategoryHistoryFailure
> {
  static override readonly access: AccessDeclaration = {
    ...CATEGORY_HISTORY_ACCESS,
    name: 'catalog.category-revision-list',
  };
  readonly #logger = new Logger('CategoryRevisionList');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CategoryHistoryDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<CategoryRevisionListOutput, CategoryHistoryFailure>> {
    const result = await this.#list(context, input);
    this.#logger.log({
      msg: 'catalog.category-revision-list',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #list(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<CategoryRevisionListOutput, CategoryHistoryFailure>> {
    if (!isAdmin(context)) return err({ code: 'access.denied' });
    const body = closedInput(input, ['categoryId', 'after', 'limit', 'bulkOnly']);
    if (!body.ok) return body;
    const id = categoryIdOf(body.value['categoryId']);
    if (!id.ok) return id;
    const limit = limitOf(body.value['limit'], REVISION_PAGE_DEFAULT, REVISION_PAGE_MAX);
    if (!limit.ok) return limit;
    const bulkOnly = boolOf(body.value['bulkOnly'], 'bulkOnly');
    if (!bulkOnly.ok) return bulkOnly;
    const after = afterOf(body.value['after']);
    if (!after.ok) return after;
    const page = await revisionPage(
      this.deps,
      context,
      categoryLoader(this.deps, context.market, id.value),
      { after: after.value, limit: limit.value, bulkOnly: bulkOnly.value },
    );
    if (!page.ok) return page;
    if (page.value === null) return err({ code: 'category.not-found' });
    return ok(page.value);
  }
}
