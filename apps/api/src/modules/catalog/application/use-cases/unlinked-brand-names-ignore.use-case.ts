import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_EDIT } from '../../contracts/permissions';
import { BrandNameIgnoredAudit, BrandNameUnignoredAudit } from '../../domain/audit';
import {
  adminAccountOf,
  closedInput,
  invalid,
  type ValidationFailure,
} from '../brands/brand-views';
import {
  nameKeyOf,
  UNLINKED_BATCH_MAX,
  UNLINKED_FILTER_KEYS,
  unlinkedFilterOf,
} from '../brands/unlinked-names';
import { readCatalogListInput } from '../lists/catalog-list-input';
import type { UnlinkedBrandNamesStore } from '../ports/unlinked-brand-names.store';
import { readUnlinkedGroups } from './unlinked-brand-names-list.use-case';

export interface UnlinkedBrandNamesIgnoreInput {
  /** true: set the names aside (Ignore); false: bring them back (Stop ignoring). */
  readonly ignored?: unknown;
  /** The name keys of the rows picked by hand, 1 to {@link UNLINKED_BATCH_MAX}. */
  readonly nameKeys?: unknown;
  /** Or every row the list's filter matches ("select all matching"): `q`, `onlyFromSeveralSellers`. */
  readonly selector?: unknown;
}

export interface UnlinkedBrandNamesIgnoreOutput {
  /** Names whose state changed. */
  readonly changed: number;
  /** Names that were already in that state, or have no unlinked product any more. */
  readonly skipped: number;
}

export type UnlinkedBrandNamesIgnoreFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'batch.too-large'; readonly max: number; readonly total?: number }
  | ValidationFailure;

export interface UnlinkedBrandNamesIgnoreDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly unlinkedNames: UnlinkedBrandNamesStore;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  readonly audit: AuditWriter;
}

/**
 * `brand.unlinked-names-ignore` (brands v2 phase 3, "Ignore" and "Stop ignoring" on the Unlinked
 * names page, one row or many): `ignored: true` sets names of the Open view aside (texts such as
 * "No brand" or "Generic" that should never become a brand), `false` brings set-aside names back.
 * The rows are `nameKeys` or every row the list's `selector` matches in the view the change leaves
 * (at most {@link UNLINKED_BATCH_MAX}; more is `batch.too-large` with the total). A name already
 * in that state, or with no unlinked product left, is skipped. One audit row per name changed,
 * with its product count. Rule: the key `catalog.brand.edit` and the admin population.
 */
export class UnlinkedBrandNamesIgnore extends UseCase<
  UnlinkedBrandNamesIgnoreInput,
  UnlinkedBrandNamesIgnoreOutput,
  UnlinkedBrandNamesIgnoreFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.unlinked-brand-names-ignore',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_EDIT.key] },
  };

  readonly #logger = new Logger('UnlinkedBrandNamesIgnore');

  constructor(
    gate: UseCaseGate,
    private readonly deps: UnlinkedBrandNamesIgnoreDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: UnlinkedBrandNamesIgnoreInput,
  ): Promise<Result<UnlinkedBrandNamesIgnoreOutput, UnlinkedBrandNamesIgnoreFailure>> {
    const result = await this.#run(context, input);
    this.#logger.log({
      msg: 'catalog.unlinked-brand-names-ignore',
      code: result.ok ? 'changed' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #run(
    context: CallContext,
    input: UnlinkedBrandNamesIgnoreInput,
  ): Promise<Result<UnlinkedBrandNamesIgnoreOutput, UnlinkedBrandNamesIgnoreFailure>> {
    const accountId = adminAccountOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['ignored', 'nameKeys', 'selector']);
    if (!body.ok) return body;
    const ignored = body.value['ignored'];
    if (typeof ignored !== 'boolean') return invalid('ignored', 'type');
    const rawKeys = body.value['nameKeys'];
    const rawSelector = body.value['selector'];
    if ((rawKeys === undefined) === (rawSelector === undefined)) {
      return invalid(rawKeys === undefined ? 'nameKeys' : 'selector', 'conflict');
    }
    let picked: string[] | null = null;
    if (rawKeys !== undefined) {
      if (!Array.isArray(rawKeys) || rawKeys.length === 0) return invalid('nameKeys', 'type');
      if (rawKeys.length > UNLINKED_BATCH_MAX) {
        return err({ code: 'batch.too-large', max: UNLINKED_BATCH_MAX, total: rawKeys.length });
      }
      picked = [];
      for (const [index, raw] of rawKeys.entries()) {
        const key = nameKeyOf(raw);
        if (key === null) return invalid(`nameKeys.${index}`, 'format');
        if (!picked.includes(key)) picked.push(key);
      }
    }
    const selector =
      rawSelector === undefined ? null : closedInput(rawSelector, [...UNLINKED_FILTER_KEYS, 'q']);
    if (selector !== null && !selector.ok) {
      return invalid(`selector.${selector.error.fields[0]?.path ?? 'body'}`, 'unknown');
    }
    let filterRecord: Record<string, unknown>;
    let q: string | null = null;
    if (selector !== null) {
      const read = readCatalogListInput(
        { q: selector.value['q'] },
        {
          sorts: ['products'] as const,
          defaultSort: 'products',
          defaultDirection: () => 'desc',
          pageDefault: 1,
          pageMax: 1,
          maxPage: 1,
          cursorIdOf: () => null,
        },
      );
      if (!read.ok) return invalid('selector.q', 'format');
      q = read.value.q;
      // The view is the one the change leaves; a selector's own view is refused if it is another.
      const view = selector.value['view'];
      if (view !== undefined && view !== (ignored ? 'open' : 'ignored')) {
        return invalid('selector.view', 'value');
      }
      filterRecord = { ...selector.value, view: ignored ? 'open' : 'ignored' };
    } else {
      filterRecord = { view: ignored ? 'open' : 'ignored' };
    }
    const filter = unlinkedFilterOf(filterRecord, q);
    if (!filter.ok) return invalid('selector', 'value');
    const { unlinkedNames } = this.deps;
    const { market } = context;

    const unit = await this.deps.unitOfWork.run<
      UnlinkedBrandNamesIgnoreOutput,
      UnlinkedBrandNamesIgnoreFailure
    >(market, async () => {
      const found = await readUnlinkedGroups(
        unlinkedNames,
        context,
        filter.value,
        'products',
        'desc',
      );
      const groups =
        picked === null
          ? found.groups
          : found.groups.filter((group) => picked.includes(group.nameKey));
      if (groups.length > UNLINKED_BATCH_MAX) {
        return err({
          code: 'batch.too-large',
          max: UNLINKED_BATCH_MAX,
          total: groups.length,
        } as const);
      }
      const asked = picked?.length ?? groups.length;
      const products = new Map(groups.map((group) => [group.nameKey, group.productCount]));
      const now = this.deps.clock.now();
      let changed: readonly { readonly id: string; readonly nameKey: string }[];
      if (ignored) {
        changed = await unlinkedNames.ignore(
          market,
          groups.map((group) => ({
            id: this.deps.ids.next<'IgnoredBrandName'>(),
            nameKey: group.nameKey,
            name: group.name,
          })),
          { accountId, now },
        );
      } else {
        // A name with no unlinked product left is not in the list, but a picked one still leaves.
        changed = await unlinkedNames.unignore(
          market,
          picked ?? groups.map((group) => group.nameKey),
        );
      }
      for (const row of changed) {
        const entry = { after: { productCount: products.get(row.nameKey) ?? 0 } };
        await this.deps.audit.record(
          context,
          ignored
            ? BrandNameIgnoredAudit.entry(row.id as Id<'IgnoredBrandName'>, entry)
            : BrandNameUnignoredAudit.entry(row.id as Id<'IgnoredBrandName'>, entry),
        );
      }
      return ok({ changed: changed.length, skipped: Math.max(0, asked - changed.length) });
    });
    return unit;
  }
}
