import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type {
  BrandContentItem,
  BrandContentUse,
  BrandContentUses,
} from '../../contracts/brand-content-uses';
import { CATALOG_BRAND_READ } from '../../contracts/permissions';
import { aliasForMergedName, sameBrandSpelling, type BrandState } from '../../domain/brand';
import { ALIAS_LINK_LIMIT } from '../brands/brand-alias-change';
import { archivedSourceSpellings } from '../brands/brand-spellings';
import { brandIdOf, invalid, type ValidationFailure } from '../brands/brand-views';
import { BULK_DECIDE_MAX } from '../lists/bulk-decide';
import type { BrandMergeStore } from '../ports/brand-merge.store';
import type { BrandRepository } from '../ports/brand.repository';
import { BRAND_MERGE_UNDO_DAYS } from './brand-merge.use-case';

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
   * This Market's published products without a brand that typed one of its spellings and would be
   * linked to the target: for a seller's proposal and for an archived brand, else 0.
   */
  readonly productsLinked: number;
  /**
   * The spellings the target would answer to from now on: the source's name (unless the target
   * already answers to it) and the source's own spellings.
   */
  readonly spellings: readonly string[];
  /** The source's own open Duplicates rows that the merge would resolve. */
  readonly duplicatesClosed: number;
  /** The public page that would forward to the target; null for a brand that never had one. */
  readonly redirect: { readonly from: string; readonly to: string } | null;
  /**
   * Why the merge would refuse this source (`brand.merge-into-itself`,
   * `brand.merge-source-archived`); null when it may go ahead, as for an archived brand whose name
   * or spelling the target took. A source already merged into this
   * target is a repeat: only this Market's remaining products move.
   */
  readonly refusal: string | null;
  /** True when the source was already merged into this target (another Market's run). */
  readonly repeat: boolean;
  /**
   * The site's content that names the source and would name the target (PR 2.2); null when it
   * could not be read. Empty for a source that would be refused, or whose content moved already.
   */
  readonly content: BrandMergeImpactContent | null;
}

/** A slider or showcase the caller may see. */
export interface BrandMergeImpactContentItem {
  readonly id: string;
  readonly name: string;
}

/**
 * The sliders and showcases, and whether the brand page's own mega menu moves. The counts are
 * always whole; a list is empty when the caller may not see that kind of content.
 */
export interface BrandMergeImpactContent {
  readonly sliderCount: number;
  readonly sliders: readonly BrandMergeImpactContentItem[];
  readonly showcaseCount: number;
  readonly showcases: readonly BrandMergeImpactContentItem[];
  readonly menuPage: boolean;
}

const NO_USES: BrandContentUse = { sliders: [], showcases: [], menuPage: false };
const NO_CONTENT = contentOf(NO_USES);

/** What the caller is told of one source's content: counts, and the items that came with a name. */
function contentOf(use: BrandContentUse): BrandMergeImpactContent {
  const named = (items: readonly BrandContentItem[]): BrandMergeImpactContentItem[] =>
    items.flatMap(({ id, name }) => (name === null ? [] : [{ id, name }]));
  return {
    sliderCount: use.sliders.length,
    sliders: named(use.sliders),
    showcaseCount: use.showcases.length,
    showcases: named(use.showcases),
    menuPage: use.menuPage,
  };
}

/** Whether the brand had a page on the site: it is live, or an approved (or backfilled) one was. */
const wasPublic = (state: BrandState): boolean =>
  state.status === 'active' ||
  (state.status === 'archived' && (state.approvedBy !== null || state.proposedBySellerId === null));

export interface BrandMergeImpactOutput {
  readonly target: BrandMergeImpactBrand;
  readonly sources: readonly BrandMergeImpactSource[];
  /** The sums over the sources that may go ahead; `sellers` counts each seller once. */
  readonly totals: {
    readonly products: number;
    readonly sellers: number;
    /** Products without a brand that would be linked, each counted once. */
    readonly productsLinked: number;
    readonly spellings: number;
    /** The sources' Duplicates rows, and the target's own when it would be left alone in its group. */
    readonly duplicatesClosed: number;
    readonly redirects: number;
    /** Distinct sliders and showcases, and brand page menus (at most one); null when unknown. */
    readonly content: {
      readonly sliders: number;
      readonly showcases: number;
      readonly menuPages: number;
    } | null;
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
  readonly contentUses: BrandContentUses;
}

/**
 * `brand.merge-impact` (brands upgrade PR 2.1, design section 6): what a merge of `sourceBrandIds`
 * into the brand would do in the request's Market, before the admin confirms it: the products and
 * sellers that move, the spellings the target takes over, the Duplicates rows resolved and the
 * public pages that would forward; and the sliders, showcases and brand page menu that would name
 * the target (PR 2.2, read by the module that owns the site's content after this unit). Read-only;
 * changes nothing. Rule: the key `catalog.brand.read` and the admin population.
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

    // The sources whose merge makes a new run, so whose content would follow.
    const following = new Set<string>();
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
        /** What each source that may go ahead would have linked, as an approval does. */
        const linking = new Map<string, readonly string[]>();
        for (const sourceId of sources.value) {
          const source = await brands.findById(market, sourceId);
          if (source === null) return err({ code: 'brand.not-found' } as const);
          const state = source.state;
          const repeat = state.status === 'archived' && state.mergedIntoId === targetId.value;
          const archived =
            state.status === 'archived' && state.mergedIntoId === null
              ? await archivedSourceSpellings(brands, market, state, targetId.value)
              : null;
          const refusal =
            sourceId === targetId.value
              ? 'brand.merge-into-itself'
              : state.status === 'archived' && !repeat && archived?.takenByTarget !== true
                ? 'brand.merge-source-archived'
                : null;
          const own = repeat ? [] : await brands.aliasesOf(market, sourceId);
          const nameAlias = repeat ? null : aliasForMergedName(state.name, target.state.name);
          const brought =
            archived === null
              ? [...(nameAlias === null ? [] : [nameAlias]), ...own]
              : archived.spellings;
          if (refusal === null && archived !== null) linking.set(sourceId, brought);
          else if (refusal === null && state.status === 'draft') {
            linking.set(sourceId, [state.name, ...own]);
          }
          const spellings = brought.filter(
            (spelling, index, all) =>
              !answers(spelling) &&
              all.findIndex((other) => sameBrandSpelling(other, spelling)) === index,
          );
          const counts = stats.byBrand.get(sourceId) ?? { products: 0, sellers: 0 };
          if (refusal === null && (!repeat || (await this.#makesRun(market, sourceId)))) {
            following.add(sourceId);
          }
          items.push({
            id: state.id,
            name: state.name,
            slug: state.slug,
            status: state.status,
            products: counts.products,
            sellers: counts.sellers,
            productsLinked: 0,
            spellings: refusal === null ? spellings : [],
            duplicatesClosed: refusal === null && open.has(sourceId) ? 1 : 0,
            redirect:
              refusal === null && !repeat && wasPublic(state)
                ? { from: state.slug, to: target.state.slug }
                : null,
            refusal,
            repeat,
            content: NO_CONTENT,
          });
        }

        const wanted = [...linking.values()].flat();
        const typed = await brands.unbrandedTexts(market, wanted);
        const linkedBy = (list: readonly string[]): number =>
          typed.reduce(
            (sum, row) =>
              list.some((spelling) => sameBrandSpelling(spelling, row.text))
                ? sum + row.count
                : sum,
            0,
          );
        const counted = items.map((item) => ({
          ...item,
          // One merge links at most this many; the rest link on their next publish.
          productsLinked: Math.min(linkedBy(linking.get(item.id) ?? []), ALIAS_LINK_LIMIT),
        }));
        const going = counted.filter((item) => item.refusal === null);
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
          sources: counted,
          totals: {
            products: going.reduce((sum, item) => sum + item.products, 0),
            sellers: sellerStats,
            productsLinked: Math.min(
              linkedBy(wanted),
              going.reduce((sum, item) => sum + item.productsLinked, 0),
            ),
            spellings: going.reduce((sum, item) => sum + item.spellings.length, 0),
            duplicatesClosed:
              going.reduce((sum, item) => sum + item.duplicatesClosed, 0) +
              (targetRowCloses ? 1 : 0),
            redirects: going.filter((item) => item.redirect !== null).length,
            content: { sliders: 0, showcases: 0, menuPages: 0 },
          },
          undoDays: BRAND_MERGE_UNDO_DAYS,
        });
      },
      { readOnly: true },
    );
    if (!read.ok || following.size === 0) return read;
    // Asked after the unit: the content's module opens a read-only unit of its own.
    const uses = await this.deps.contentUses.usesOf(context, {
      targetId: targetId.value,
      brandIds: [...following],
    });
    const items = read.value.sources.map((item) =>
      following.has(item.id)
        ? { ...item, content: uses === null ? null : contentOf(uses.get(item.id) ?? NO_USES) }
        : item,
    );
    const known = [...following].map((id) => uses?.get(id) ?? NO_USES);
    const distinct = (of: 'sliders' | 'showcases'): number =>
      new Set(known.flatMap((use) => use[of].map((entry) => entry.id))).size;
    return ok({
      ...read.value,
      sources: items,
      totals: {
        ...read.value.totals,
        content:
          uses === null
            ? null
            : {
                sliders: distinct('sliders'),
                showcases: distinct('showcases'),
                // The target's page has one menu: the first source's goes there, the others stay.
                menuPages: known.some((use) => use.menuPage) ? 1 : 0,
              },
      },
    });
  }

  /** Whether merging this already merged source again would make a run of this Market. */
  async #makesRun(market: MarketContext, sourceId: Id<'Brand'>): Promise<boolean> {
    const open = await this.deps.merges.openMergeOf(market, sourceId);
    return open !== null && (await this.deps.merges.runOf(market, open.id)) === null;
  }
}

/** The sources from an array or a comma-separated query value: 1 to 50 distinct brand ids (a bulk merge). */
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
  if (list.length > BULK_DECIDE_MAX) return invalid('sourceBrandIds', 'too-many');
  const ids: Id<'Brand'>[] = [];
  for (const [index, item] of list.entries()) {
    const parsed = brandIdOf(item, `sourceBrandIds.${index}`);
    if (!parsed.ok) return parsed;
    if (ids.includes(parsed.value)) return invalid(`sourceBrandIds.${index}`, 'duplicate');
    ids.push(parsed.value);
  }
  return ok(ids);
}
