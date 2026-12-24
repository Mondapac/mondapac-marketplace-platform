import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_READ } from '../../contracts/permissions';
import { aliasForMergedName, sameBrandSpelling } from '../../domain/brand';
import { brandIdOf, invalid, type ValidationFailure } from '../brands/brand-views';
import type { BrandMergeStore } from '../ports/brand-merge.store';
import type { BrandRepository } from '../ports/brand.repository';
import { BRAND_MERGE_UNDO_DAYS, MAX_MERGE_SOURCES } from './brand-merge.use-case';

export interface BrandMergeImpactInput {
  /** The target: the brand that keeps the products. */
  readonly brandId?: unknown;
  /** The sources, as an array or a comma-separated text (the query string). */
  readonly sourceBrandIds?: unknown;
}

/** A brand as the impact box names it. */
export interface BrandMergeImpactBrand {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly status: string;
}

/** What merging one source would do. */
export interface BrandMergeImpactSource extends BrandMergeImpactBrand {
  /** This Market's products that point at the source, and their distinct sellers. */
  readonly products: number;
  readonly sellers: number;
  /**
   * The spellings the target would answer to from now on: the source's name (unless the target
   * already answers to it) and the source's own spellings.
   */
  readonly spellings: readonly string[];
  /** The source's own open Duplicates rows that the merge would resolve. */
  readonly duplicatesClosed: number;
  /** The public page that would forward to the target; null for a brand that has none (a draft). */
  readonly redirect: { readonly from: string; readonly to: string } | null;
  /**
   * Why the merge would refuse this source (`brand.merge-into-itself`,
   * `brand.merge-source-archived`); null when it may go ahead. A source already merged into this
   * target is a repeat: only this Market's remaining products move.
   */
  readonly refusal: string | null;
  /** True when the source was already merged into this target (another Market's run). */
  readonly repeat: boolean;
}

export interface BrandMergeImpactOutput {
  readonly target: BrandMergeImpactBrand;
  readonly sources: readonly BrandMergeImpactSource[];
  /** The sums over the sources that may go ahead; `sellers` counts each seller once. */
  readonly totals: {
    readonly products: number;
    readonly sellers: number;
    readonly spellings: number;
    /** The sources' Duplicates rows, and the target's own when it would be left alone in its group. */
    readonly duplicatesClosed: number;
    readonly redirects: number;
  };
  /** How many days the merge can be undone. */
  readonly undoDays: number;
}

export type BrandMergeImpactFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'brand.not-found' }
  | { readonly code: 'brand.merge-target-not-active' }
  | ValidationFailure;

export interface BrandMergeImpactDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brands: BrandRepository;
  readonly merges: BrandMergeStore;
}

/**
 * `brand.merge-impact` (brands upgrade PR 2.1, design section 6): what a merge of `sourceBrandIds`
 * into the brand would do in the request's Market, before the admin confirms it: the products and
 * sellers that move, the spellings the target takes over, the Duplicates rows resolved and the
 * public pages that would forward. Read-only; changes nothing. The content references of the site
 * (slider, mega menu, showcases) are added by PR 2.2. Rule: the key `catalog.brand.read` and the
 * admin population.
 */
export class BrandMergeImpact extends UseCase<
  BrandMergeImpactInput,
  BrandMergeImpactOutput,
  BrandMergeImpactFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.brand-merge-impact',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_READ.key] },
  };

  readonly #logger = new Logger('BrandMergeImpact');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandMergeImpactDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BrandMergeImpactInput,
  ): Promise<Result<BrandMergeImpactOutput, BrandMergeImpactFailure>> {
    const result = await this.#read(context, input ?? {});
    this.#logger.log({
      msg: 'catalog.brand-merge-impact',
      code: result.ok ? 'read' : result.error.code,
      ...(result.ok ? { sources: result.value.sources.length } : {}),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #read(
    context: CallContext,
    input: BrandMergeImpactInput,
  ): Promise<Result<BrandMergeImpactOutput, BrandMergeImpactFailure>> {
    if (context.actor.kind !== 'authenticated' || context.actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const targetId = brandIdOf(input.brandId, 'brandId');
    if (!targetId.ok) return err({ code: 'brand.not-found' });
    const sources = parseSourceList(input.sourceBrandIds);
    if (!sources.ok) return sources;
    const { market } = context;
    const { brands, merges } = this.deps;

    const read = await this.deps.unitOfWork.run<BrandMergeImpactOutput, BrandMergeImpactFailure>(
      market,
      async () => {
        const target = await brands.findById(market, targetId.value);
        if (target === null) return err({ code: 'brand.not-found' } as const);
        if (target.state.status !== 'active') {
          return err({ code: 'brand.merge-target-not-active' } as const);
        }
        const stats = await merges.productStats(market, sources.value);
        const open = new Set(await merges.openCandidates(market, sources.value));
        const targetAliases = await brands.aliasesOf(market, targetId.value);
        const answers = (spelling: string): boolean =>
          sameBrandSpelling(spelling, target.state.name) ||
          targetAliases.some((alias) => sameBrandSpelling(alias, spelling));

        const items: BrandMergeImpactSource[] = [];
        for (const sourceId of sources.value) {
          const source = await brands.findById(market, sourceId);
          if (source === null) return err({ code: 'brand.not-found' } as const);
          const state = source.state;
          const repeat = state.status === 'archived' && state.mergedIntoId === targetId.value;
          const refusal =
            sourceId === targetId.value
              ? 'brand.merge-into-itself'
              : state.status === 'archived' && !repeat
                ? 'brand.merge-source-archived'
                : null;
          const own = repeat ? [] : await brands.aliasesOf(market, sourceId);
          const nameAlias = repeat ? null : aliasForMergedName(state.name, target.state.name);
          const spellings = [...(nameAlias === null ? [] : [nameAlias]), ...own].filter(
            (spelling, index, all) =>
              !answers(spelling) &&
              all.findIndex((other) => sameBrandSpelling(other, spelling)) === index,
          );
          const counts = stats.byBrand.get(sourceId) ?? { products: 0, sellers: 0 };
          items.push({
            id: state.id,
            name: state.name,
            slug: state.slug,
            status: state.status,
            products: counts.products,
            sellers: counts.sellers,
            spellings: refusal === null ? spellings : [],
            duplicatesClosed: refusal === null && open.has(sourceId) ? 1 : 0,
            redirect:
              refusal === null && !repeat && state.status === 'active'
                ? { from: state.slug, to: target.state.slug }
                : null,
            refusal,
            repeat,
          });
        }

        const going = items.filter((item) => item.refusal === null);
        // The target's own row is resolved too when every other open row of its group goes.
        const group = await merges.openGroupOf(market, targetId.value);
        const goingIds = new Set(going.map((item) => item.id));
        const targetRowCloses =
          group.length > 1 && group.every((id) => id === targetId.value || goingIds.has(id));
        const sellerStats =
          going.length === items.length
            ? stats.sellers
            : (
                await merges.productStats(
                  market,
                  going.map((item) => item.id as Id<'Brand'>),
                )
              ).sellers;
        return ok({
          target: {
            id: target.state.id,
            name: target.state.name,
            slug: target.state.slug,
            status: target.state.status,
          },
          sources: items,
          totals: {
            products: going.reduce((sum, item) => sum + item.products, 0),
            sellers: sellerStats,
            spellings: going.reduce((sum, item) => sum + item.spellings.length, 0),
            duplicatesClosed:
              going.reduce((sum, item) => sum + item.duplicatesClosed, 0) +
              (targetRowCloses ? 1 : 0),
            redirects: going.filter((item) => item.redirect !== null).length,
          },
          undoDays: BRAND_MERGE_UNDO_DAYS,
        });
      },
      { readOnly: true },
    );
    return read;
  }
}

/** The sources from an array or a comma-separated query value: 1 to 10 distinct brand ids. */
function parseSourceList(raw: unknown): Result<Id<'Brand'>[], ValidationFailure> {
  const list =
    typeof raw === 'string'
      ? raw.split(',').map((item) => item.trim())
      : Array.isArray(raw)
        ? raw
        : null;
  if (list === null) return invalid('sourceBrandIds', 'required');
  if (list.length === 0 || (list.length === 1 && list[0] === '')) {
    return invalid('sourceBrandIds', 'required');
  }
  if (list.length > MAX_MERGE_SOURCES) return invalid('sourceBrandIds', 'too-many');
  const ids: Id<'Brand'>[] = [];
  for (const [index, item] of list.entries()) {
    const parsed = brandIdOf(item, `sourceBrandIds.${index}`);
    if (!parsed.ok) return parsed;
    if (ids.includes(parsed.value)) return invalid(`sourceBrandIds.${index}`, 'duplicate');
    ids.push(parsed.value);
  }
  return ok(ids);
}
