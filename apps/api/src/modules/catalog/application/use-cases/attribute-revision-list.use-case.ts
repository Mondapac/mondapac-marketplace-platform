import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { closedInput } from '../brands/brand-views';
import { attributeIdOf } from '../attributes/attribute-admin-views';
import { REVISION_PAGE_DEFAULT, REVISION_PAGE_MAX } from '../history/revision-history-views';
import { afterOf, revisionPage } from '../history/revision-history-read';
import {
  type AttributeHistoryDependencies,
  type RevisionItem,
  type AttributeHistoryFailure,
  ACCESS,
  isAdmin,
  attributeLoader,
  limitOf,
  boolOf,
} from '../attributes/attribute-history-read';

// ---- 1. the revision list -------------------------------------------------------------------

export interface AttributeRevisionListOutput {
  /** Newest first. */
  readonly items: readonly RevisionItem[];
  /** The `after` of the next page (a revision number), or null on the last page. */
  readonly next: number | null;
}

/**
 * `catalog.attribute-revision-list`: the revisions of one attribute, newest first, each with
 * who, when, its source, a summary of counts per group and whether it is a bulk change. Keyset
 * paged by `after` (the revision number the last page ended on), `limit` 1 to 50 (default 20);
 * `bulkOnly` keeps only bulk changes. Rule `catalog.attribute.view`, admin population.
 */
export class AttributeRevisionList extends UseCase<
  Record<string, unknown>,
  AttributeRevisionListOutput,
  AttributeHistoryFailure
> {
  static override readonly access: AccessDeclaration = {
    ...ACCESS,
    name: 'catalog.attribute-revision-list',
  };
  readonly #logger = new Logger('AttributeRevisionList');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AttributeHistoryDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<AttributeRevisionListOutput, AttributeHistoryFailure>> {
    const result = await this.#list(context, input);
    this.#logger.log({
      msg: 'catalog.attribute-revision-list',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #list(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<AttributeRevisionListOutput, AttributeHistoryFailure>> {
    if (!isAdmin(context)) return err({ code: 'access.denied' });
    const body = closedInput(input, ['attributeId', 'after', 'limit', 'bulkOnly']);
    if (!body.ok) return body;
    const id = attributeIdOf(body.value['attributeId']);
    if (id === null) return err({ code: 'attribute.not-found' });
    const limit = limitOf(body.value['limit'], REVISION_PAGE_DEFAULT, REVISION_PAGE_MAX);
    if (!limit.ok) return limit;
    const bulkOnly = boolOf(body.value['bulkOnly'], 'bulkOnly');
    if (!bulkOnly.ok) return bulkOnly;
    const after = afterOf(body.value['after']);
    if (!after.ok) return after;
    const page = await revisionPage(
      this.deps,
      context,
      attributeLoader(this.deps, context.market, id),
      { after: after.value, limit: limit.value, bulkOnly: bulkOnly.value },
    );
    if (!page.ok) return page;
    if (page.value === null) return err({ code: 'attribute.not-found' });
    return ok(page.value);
  }
}
