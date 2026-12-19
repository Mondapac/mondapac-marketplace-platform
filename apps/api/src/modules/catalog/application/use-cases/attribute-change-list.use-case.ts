import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { closedInput } from '../brands/brand-views';
import { attributeIdOf } from '../attributes/attribute-admin-views';
import { CHANGE_PAGE_DEFAULT, CHANGE_PAGE_MAX } from '../attributes/attribute-history-views';
import {
  type AttributeHistoryDependencies,
  type ChangeRow,
  type AttributeHistoryFailure,
  ACCESS,
  isAdmin,
  limitOf,
  FILTER_KEYS,
  filterOf,
  collect,
  cursorOf,
  nameRows,
} from '../attributes/attribute-history-read';

// ---- 3. the changes of every revision (the Changes view) -----------------------------------

export interface AttributeChangeListOutput {
  /** Newest revision first. */
  readonly items: readonly ChangeRow[];
  /** The `after` of the next page (`<revision>.<offset>`), or null on the last page. */
  readonly next: string | null;
}

/**
 * `catalog.attribute-change-list`: one row per change across the revisions, newest first (the
 * Changes view). Filters: `group`, `q`, `revision`, `from` and `to` (YYYY-MM-DD, UTC); keyset
 * paged by `after` (from `next`) and `limit` 1 to 200 (default 50). Rule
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
    const body = closedInput(input, ['attributeId', ...FILTER_KEYS, 'after', 'limit']);
    if (!body.ok) return body;
    const id = attributeIdOf(body.value['attributeId']);
    if (id === null) return err({ code: 'attribute.not-found' });
    const filter = filterOf(body.value);
    if (!filter.ok) return filter;
    const limit = limitOf(body.value['limit'], CHANGE_PAGE_DEFAULT, CHANGE_PAGE_MAX);
    if (!limit.ok) return limit;
    const cursor = cursorOf(body.value['after']);
    if (!cursor.ok) return cursor;
    const collected = await collect(
      this.deps,
      context.market,
      id,
      filter.value,
      cursor.value,
      limit.value,
    );
    if (!collected.ok) return collected;
    if (collected.value === null) return err({ code: 'attribute.not-found' });
    const rows = await nameRows(this.deps, context, collected.value);
    if (!rows.ok) return rows;
    return ok({ items: rows.value, next: collected.value.next });
  }
}
