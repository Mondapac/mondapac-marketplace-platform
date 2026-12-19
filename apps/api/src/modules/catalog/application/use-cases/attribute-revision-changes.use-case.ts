import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { closedInput, invalid } from '../brands/brand-views';
import { attributeIdOf } from '../attributes/attribute-admin-views';
import {
  CHANGE_PAGE_DEFAULT,
  CHANGE_PAGE_MAX,
  matchesSearch,
  type HistoryChange,
} from '../attributes/attribute-history-views';
import {
  type AttributeHistoryDependencies,
  type RevisionItem,
  type AttributeHistoryFailure,
  ACCESS,
  isAdmin,
  walk,
  authorsOf,
  itemOf,
  intOf,
  limitOf,
  searchOf,
  groupOf,
} from '../attributes/attribute-history-read';

// ---- 2. the changes of one revision ---------------------------------------------------------

export interface AttributeRevisionChangesOutput {
  readonly revision: RevisionItem;
  readonly items: readonly HistoryChange[];
  /** All changes of the revision that pass the filter (not only this page). */
  readonly total: number;
  /** The `after` (an offset) of the next page, or null on the last page. */
  readonly next: number | null;
}

/**
 * `catalog.attribute-revision-changes`: the changes of one revision in display order
 * (settings, values added, removed, changed, translations), optionally one `group`, filtered by
 * `q`, paged by `after` (offset) and `limit` 1 to 200 (default 50). The History tab fetches it
 * when a card opens and again for "Show all N". Rule `catalog.attribute.view`, admin population.
 */
export class AttributeRevisionChanges extends UseCase<
  Record<string, unknown>,
  AttributeRevisionChangesOutput,
  AttributeHistoryFailure
> {
  static override readonly access: AccessDeclaration = {
    ...ACCESS,
    name: 'catalog.attribute-revision-changes',
  };
  readonly #logger = new Logger('AttributeRevisionChanges');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AttributeHistoryDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<AttributeRevisionChangesOutput, AttributeHistoryFailure>> {
    const result = await this.#read(context, input);
    this.#logger.log({
      msg: 'catalog.attribute-revision-changes',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #read(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<AttributeRevisionChangesOutput, AttributeHistoryFailure>> {
    if (!isAdmin(context)) return err({ code: 'access.denied' });
    const body = closedInput(input, ['attributeId', 'revisionNo', 'group', 'q', 'after', 'limit']);
    if (!body.ok) return body;
    const id = attributeIdOf(body.value['attributeId']);
    if (id === null) return err({ code: 'attribute.not-found' });
    const no = intOf(body.value['revisionNo']);
    if (no === null || no < 1) return err({ code: 'revision.not-found' });
    const group = groupOf(body.value['group']);
    if (!group.ok) return group;
    const q = searchOf(body.value['q']);
    if (!q.ok) return q;
    const limit = limitOf(body.value['limit'], CHANGE_PAGE_DEFAULT, CHANGE_PAGE_MAX);
    if (!limit.ok) return limit;
    let offset = 0;
    if (body.value['after'] !== undefined) {
      const raw = intOf(body.value['after']);
      if (raw === null || raw < 0) return invalid('after', 'format');
      offset = raw;
    }
    const batch = await walk(this.deps, context.market, id, no + 1, 1);
    if (!batch.ok) return batch;
    if (batch.value === null) return err({ code: 'attribute.not-found' });
    const entry = batch.value.walked[0];
    if (entry === undefined || entry.revision.revisionNo !== no) {
      return err({ code: 'revision.not-found' });
    }
    const names = await authorsOf(this.deps, context, [entry.revision]);
    if (!names.ok) return names;
    const kept = entry.changes.filter(
      (change) =>
        (group.value === null || change.group === group.value) &&
        (q.value === null || matchesSearch(change, q.value)),
    );
    const items = kept.slice(offset, offset + limit.value);
    return ok({
      revision: itemOf(entry, names.value),
      items,
      total: kept.length,
      next: offset + items.length < kept.length ? offset + items.length : null,
    });
  }
}
