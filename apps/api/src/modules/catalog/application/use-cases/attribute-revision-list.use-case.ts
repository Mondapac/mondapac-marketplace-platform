import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { closedInput, invalid } from '../brands/brand-views';
import { attributeIdOf } from '../attributes/attribute-admin-views';
import {
  HISTORY_SCAN_MAX,
  REVISION_PAGE_DEFAULT,
  REVISION_PAGE_MAX,
  isBulk,
} from '../attributes/attribute-history-views';
import {
  type AttributeHistoryDependencies,
  type RevisionItem,
  type AttributeHistoryFailure,
  ACCESS,
  isAdmin,
  type Walked,
  walk,
  authorsOf,
  itemOf,
  intOf,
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
    let after: number | null = null;
    if (body.value['after'] !== undefined) {
      after = intOf(body.value['after']);
      if (after === null || after < 1) return invalid('after', 'format');
    }
    const picked: Walked[] = [];
    let below = after;
    let next: number | null = null;
    let scanned = 0;
    while (true) {
      const batch = await walk(this.deps, context.market, id, below, limit.value);
      if (!batch.ok) return batch;
      if (batch.value === null) return err({ code: 'attribute.not-found' });
      const { walked, more } = batch.value;
      let stoppedAt: number | null = null;
      for (const entry of walked) {
        scanned += 1;
        if (!bulkOnly.value || isBulk(entry.changes)) picked.push(entry);
        if (picked.length === limit.value) {
          stoppedAt = entry.revision.revisionNo;
          break;
        }
      }
      const last = walked[walked.length - 1];
      if (stoppedAt !== null) {
        // Another revision exists below the one the page ended on when this batch had more
        // entries, or older ones remain.
        const rest = walked.some((entry) => entry.revision.revisionNo < stoppedAt);
        next = rest || more ? stoppedAt : null;
        break;
      }
      if (!more || last === undefined) break;
      below = last.revision.revisionNo;
      if (scanned >= HISTORY_SCAN_MAX) {
        // Not a full page yet but the scan budget is spent: resume from here, never cut.
        next = below;
        break;
      }
    }
    const names = await authorsOf(
      this.deps,
      context,
      picked.map((entry) => entry.revision),
    );
    if (!names.ok) return names;
    return ok({ items: picked.map((entry) => itemOf(entry, names.value)), next });
  }
}
