import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_EDIT } from '../../contracts/permissions';
import type { BrandState } from '../../domain/brand';
import {
  BRAND_FILTER_KEYS,
  brandIdOf,
  brandListFilterOf,
  closedInput,
} from '../brands/brand-views';
import {
  BULK_DECIDE_MAX,
  parseBulkItems,
  runBulkDecide,
  type BulkDecideItem,
} from '../lists/bulk-decide';
import {
  adminOnly,
  refuse,
  type BulkDecideOutput,
  type BulkDecideRefusal,
} from '../lists/bulk-decide-shared';
import type { BrandReader } from '../ports/brand.reader';
import type { BrandApprove } from './brand-approve.use-case';
import type { BrandArchive } from './brand-archive.use-case';
import type { BrandEdit } from './brand-edit.use-case';
import type { BrandMerge, BrandMergeOutput } from './brand-merge.use-case';

/** The actions of the Brands list's Bulk action menu. */
export const BRAND_BULK_ACTIONS = [
  'approve',
  'turn-down',
  'archive',
  'merge',
  'set-origin',
] as const;
export type BrandBulkAction = (typeof BRAND_BULK_ACTIONS)[number];

export interface BrandBulkDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brandReader: BrandReader;
  readonly brandApprove: BrandApprove;
  readonly brandArchive: BrandArchive;
  readonly brandEdit: BrandEdit;
  readonly brandMerge: BrandMerge;
}

const KEYS = [
  'action',
  'items',
  'selector',
  'reason',
  'products',
  'targetBrandId',
  'originCountry',
] as const;
const SELECTOR_KEYS = [...BRAND_FILTER_KEYS, 'q'] as const;
const COUNTRY_CODE = /^[A-Z]{2}$/;

/**
 * The bulk answer; a merge also lists the merge records it made, for the Undo of them all, and how
 * many products moved or were linked in all.
 */
export type BrandBulkOutput = BulkDecideOutput & {
  readonly mergeIds?: readonly string[];
  readonly productsMoved?: number;
};

/**
 * `brand.bulk` (admin Brands list, Bulk action): `approve`, `turn-down` (archive a seller
 * proposal; draft rows only), `archive` (any brand not archived; `products: "unlink"` leaves the
 * products of the rows without a brand, and without it a row that has products is skipped with
 * `brand.products-choice-required`), `merge` (every row into
 * `targetBrandId`, an active brand) and `set-origin` (`originCountry`, two uppercase letters, or
 * null to clear). The rows are `items` (`{ id, version }`, 1 to 50) or a `selector` (the list
 * filter and `q`; it must match at most 50 brands, else `batch.too-large` with `total`). Each row
 * goes through the single use case as the caller, in its own unit with its own audit row, key
 * check and version check, so a bulk request grants nothing the single action does not and a row
 * that changed or is in the wrong state is skipped, never forced. A merge answers `mergeIds`, the
 * merge records it made (brands upgrade PR 2.1), so the admin's one Undo can take them all back.
 */
export class BrandBulk extends UseCase<unknown, BrandBulkOutput, BulkDecideRefusal> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.brand-bulk',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_EDIT.key] },
  };

  readonly #logger = new Logger('BrandBulk');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandBulkDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: unknown,
  ): Promise<Result<BrandBulkOutput, BulkDecideRefusal>> {
    const result = await this.#run(context, input);
    this.#logger.log({
      msg: 'catalog.brand-bulk',
      code: result.ok ? 'done' : result.error.code,
      ...(result.ok ? { rows: result.value.results.length } : {}),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #run(
    context: CallContext,
    input: unknown,
  ): Promise<Result<BrandBulkOutput, BulkDecideRefusal>> {
    if (!adminOnly(context)) return err({ code: 'access.denied' });
    const body = closedInput(input, KEYS);
    if (!body.ok) return err(body.error);
    const action = (BRAND_BULK_ACTIONS as readonly unknown[]).includes(body.value['action'])
      ? (body.value['action'] as BrandBulkAction)
      : null;
    if (action === null) return refuse('action', 'value');
    const params = this.#params(action, body.value);
    if (!params.ok) return params;

    const rows = await this.#rows(context, body.value);
    if (!rows.ok) return rows;
    const { market } = context;
    const read = await this.deps.unitOfWork.run(
      market,
      async () => {
        const states = await this.deps.brandReader.byIds(
          market,
          rows.value.map((item) => item.id as Id<'Brand'>),
        );
        const target =
          params.value.targetBrandId === null
            ? null
            : ((await this.deps.brandReader.byIds(market, [params.value.targetBrandId]))[0] ??
              null);
        return ok({ states: new Map(states.map((state) => [state.id as string, state])), target });
      },
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    const { states, target } = read.value;
    if (action === 'merge') {
      if (target === null) return refuse('targetBrandId', 'not-found');
      if (target.status !== 'active') return refuse('targetBrandId', 'not-active');
    }

    // The merge records of a bulk merge, so one Undo can take them all back (brands upgrade 2.1).
    const mergeIds: string[] = [];
    let productsMoved = 0;
    const done = await runBulkDecide(rows.value, async (item) => {
      const state = states.get(item.id);
      if (state === undefined) return err({ code: 'brand.not-found' });
      const answer = await this.#decide(context, action, item, state, params.value);
      if (answer.ok && action === 'merge') {
        const merged = (answer.value as BrandMergeOutput).merged;
        for (const row of merged) {
          if (row.mergeId !== null) mergeIds.push(row.mergeId);
          productsMoved += row.productsMoved + row.productsLinked;
        }
      }
      return answer;
    });
    return ok(
      action === 'merge' ? { action, ...done, mergeIds, productsMoved } : { action, ...done },
    );
  }

  #decide(
    context: CallContext,
    action: BrandBulkAction,
    item: BulkDecideItem,
    state: BrandState,
    params: Params,
  ): Promise<Result<unknown, { readonly code: string }>> {
    switch (action) {
      case 'approve':
        return this.deps.brandApprove.execute(context, { brandId: item.id, version: item.version });
      case 'turn-down':
      case 'archive':
        // A turn-down is the archive of a proposal: a brand that is already live is not one.
        if (action === 'turn-down' && state.status !== 'draft') {
          return Promise.resolve(err({ code: 'brand.not-draft' }));
        }
        return this.deps.brandArchive.execute(context, {
          brandId: item.id,
          version: item.version,
          ...(params.reason === null ? {} : { reason: params.reason }),
          ...(params.products === null ? {} : { products: params.products }),
        });
      case 'merge':
        // The merge names no version of its own: a row that changed since the list is skipped.
        if (state.version !== item.version) return Promise.resolve(err({ code: 'conflict.stale' }));
        return this.deps.brandMerge.execute(context, {
          brandId: params.targetBrandId,
          sourceBrandIds: [item.id],
        });
      case 'set-origin':
        return this.deps.brandEdit.execute(context, {
          brandId: item.id,
          version: item.version,
          name: state.name,
          summary: state.summary,
          originCountry: params.originCountry,
          logoImageId: state.logoImageId,
          logoAlt: state.logoAlt,
          headerImageId: state.headerImageId,
        });
    }
  }

  #params(
    action: BrandBulkAction,
    body: Readonly<Record<string, unknown>>,
  ): Result<Params, BulkDecideRefusal> {
    const allowed: Record<BrandBulkAction, readonly string[]> = {
      approve: [],
      'turn-down': ['reason', 'products'],
      archive: ['reason', 'products'],
      merge: ['targetBrandId'],
      'set-origin': ['originCountry'],
    };
    for (const key of ['reason', 'products', 'targetBrandId', 'originCountry']) {
      if (body[key] !== undefined && !allowed[action].includes(key)) return refuse(key, 'unknown');
    }
    let reason: string | null = null;
    if (body['reason'] !== undefined && body['reason'] !== null) {
      if (typeof body['reason'] !== 'string') return refuse('reason', 'type');
      // The single archive checks the text itself; an unusable reason fails each row alike.
      reason = body['reason'];
    }
    const products = body['products'] ?? null;
    if (products !== null && products !== 'unlink') {
      return refuse('products', typeof products === 'string' ? 'unknown' : 'type');
    }
    let targetBrandId: Id<'Brand'> | null = null;
    if (action === 'merge') {
      const parsed = brandIdOf(body['targetBrandId'], 'targetBrandId');
      if (!parsed.ok) return refuse('targetBrandId', 'format');
      targetBrandId = parsed.value;
    }
    let originCountry: string | null = null;
    if (action === 'set-origin') {
      const raw = body['originCountry'];
      if (raw === undefined) return refuse('originCountry', 'required');
      if (raw !== null) {
        if (typeof raw !== 'string' || !COUNTRY_CODE.test(raw)) {
          return refuse('originCountry', 'format');
        }
        originCountry = raw;
      }
    }
    return ok({ reason, products, targetBrandId, originCountry });
  }

  /** The rows: the explicit items, or what the selector matches (at most 50). */
  async #rows(
    context: CallContext,
    body: Readonly<Record<string, unknown>>,
  ): Promise<Result<readonly BulkDecideItem[], BulkDecideRefusal>> {
    const hasItems = body['items'] !== undefined;
    const hasSelector = body['selector'] !== undefined;
    if (hasItems === hasSelector) return refuse(hasItems ? 'selector' : 'items', 'conflict');
    if (hasItems) return parseBulkItems(body['items']);
    const selector = closedInput(body['selector'], SELECTOR_KEYS);
    if (!selector.ok) return err(selector.error);
    const filtered = brandListFilterOf(selector.value);
    if (!filtered.ok) return err(filtered.error);
    const q = selector.value['q'];
    if (q !== undefined && q !== null && (typeof q !== 'string' || q.length > 120)) {
      return refuse('selector.q', 'length');
    }
    const filter = {
      ...filtered.value,
      search: typeof q === 'string' && q.trim() !== '' ? q.trim() : null,
    };
    // A selector with no condition would match every brand of a small Market: refuse it.
    const f = filtered.value;
    const conditioned =
      filter.search !== null ||
      f.status !== null ||
      f.originCountry !== null ||
      f.createdFrom !== null ||
      f.createdTo !== null ||
      f.onlyWithoutLogo ||
      f.onlyWithoutProducts ||
      f.onlyProposedBySellers ||
      f.missingLocale !== null;
    if (!conditioned) return refuse('selector', 'required');
    const { market } = context;
    const found = await this.deps.unitOfWork.run(
      market,
      async () => {
        const total = await this.deps.brandReader.count(market, filter);
        const page =
          total > BULK_DECIDE_MAX
            ? []
            : await this.deps.brandReader.page(market, {
                ...filter,
                sort: 'name',
                direction: 'asc',
                offset: 0,
                limit: BULK_DECIDE_MAX,
              });
        return ok({ total, page });
      },
      { readOnly: true },
    );
    if (!found.ok) return err({ code: 'access.unavailable' });
    if (found.value.total > BULK_DECIDE_MAX) {
      return err({ code: 'batch.too-large', max: BULK_DECIDE_MAX });
    }
    if (found.value.page.length === 0) return refuse('selector', 'empty');
    return ok(found.value.page.map((state) => ({ id: state.id, version: state.version })));
  }
}

interface Params {
  readonly reason: string | null;
  readonly products: 'unlink' | null;
  readonly targetBrandId: Id<'Brand'> | null;
  readonly originCountry: string | null;
}
