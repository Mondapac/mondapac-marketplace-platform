import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_READ } from '../../contracts/permissions';
import type { BrandPictureView } from '../../domain/brand-image';
import { brandPicturesOf } from '../brands/brand-pictures';
import {
  brandTextViewOf,
  brandTranslationCounts,
  type BrandTextView,
  type BrandTranslationCounts,
} from '../brands/brand-texts';
import { brandIdOf, viewOf, type BrandView, type ValidationFailure } from '../brands/brand-views';
import type { BrandImageStore } from '../ports/brand-image.store';
import { brandNameKey, sameBrandSpelling } from '../../domain/brand';
import type { BrandReader } from '../ports/brand.reader';
import type { BrandRepository } from '../ports/brand.repository';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { SellerNamesReader } from '../ports/seller-names.reader';

export interface BrandGetInput {
  readonly brandId: unknown;
}

export interface BrandGetOutput extends BrandView {
  readonly aliases: readonly string[];
  /** The spellings an archive set free; a Restore gives them back (brands upgrade PR 2.3). */
  readonly archivedAliases: readonly string[];
  /** Per spelling of `aliases`, the published products with this brand that typed it. */
  readonly aliasProducts: readonly { readonly alias: string; readonly productCount: number }[];
  /**
   * Names under Unlinked names that differ from the brand's name or a spelling only in spaces or
   * punctuation, the most used first; empty unless the brand is active.
   */
  readonly unlinkedNames: readonly { readonly name: string; readonly productCount: number }[];
  /**
   * For a proposal, the published products without a brand that typed its name or a spelling: what
   * an approval links. Null for any other brand.
   */
  readonly unbrandedProductCount: number | null;
  /** The translations of the short description, one per language that has one. */
  readonly texts: readonly BrandTextView[];
  /** How many of the Market's further languages have an up-to-date translation. */
  readonly translations: BrandTranslationCounts;
  /** Products of the request's Market that point at this brand, whatever their status. */
  readonly productCount: number;
  /** Published products of the request's Market with this brand (the list's Products column). */
  readonly publishedProductCount: number;
  /** Distinct sellers who own those published products. */
  readonly sellerCount: number;
  /** The logo with the paths of its sizes, or null. */
  readonly logo: BrandPictureView | null;
  /** The header picture with the paths of its sizes, or null. */
  readonly header: BrandPictureView | null;
  /** The store name of the proposing seller; null when none or it cannot be read. */
  readonly proposedBySellerName: string | null;
  /** The name of the brand this one was merged into; null when not merged. */
  readonly mergedIntoName: string | null;
}

export type BrandGetFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'brand.not-found' }
  | ValidationFailure;

export interface BrandGetDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brandReader: BrandReader;
  readonly brands: Pick<BrandRepository, 'unbrandedTexts'>;
  readonly brandImages: BrandImageStore;
  readonly sellerNames: SellerNamesReader;
  readonly policy: Pick<CatalogMarketPolicy, 'locales'>;
}

interface TypedText {
  readonly text: string;
  readonly count: number;
}

/** The products whose text is one of these spellings, as a publish matches them. */
const productsTyping = (spellings: readonly string[], texts: readonly TypedText[]): number =>
  texts.reduce(
    (sum, row) =>
      spellings.some((spelling) => sameBrandSpelling(spelling, row.text)) ? sum + row.count : sum,
    0,
  );

/** One entry per name key, called by its most typed text, as the Unlinked names list does. */
function unlinkedNamesOf(
  rows: readonly (TypedText & { readonly nameKey: string })[],
): BrandGetOutput['unlinkedNames'] {
  const byKey = new Map<string, { name: string; most: number; productCount: number }>();
  for (const { nameKey, text, count } of [...rows].sort((a, b) => (a.text < b.text ? -1 : 1))) {
    const entry = byKey.get(nameKey) ?? { name: text, most: 0, productCount: 0 };
    if (count > entry.most) Object.assign(entry, { name: text, most: count });
    entry.productCount += count;
    byKey.set(nameKey, entry);
  }
  return [...byKey.values()]
    .sort((a, b) => b.productCount - a.productCount || (a.name < b.name ? -1 : 1))
    .map(({ name, productCount }) => ({ name, productCount }));
}

/**
 * `brand.get` (catalog brand package; brands v2 phase 2 page): one brand of any status, with its
 * aliases, the number of the request's Market products that use it (all, and published with their
 * sellers), the products each spelling linked, the similar names still unlinked, what a proposal's
 * approval would link, its translations, its pictures with their paths, and the names of the proposing seller and merge target. A malformed id is `brand.not-found`, like an unknown
 * one. Rule: the key `catalog.brand.read` and the admin population.
 */
export class BrandGet extends UseCase<BrandGetInput, BrandGetOutput, BrandGetFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.brand-get',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_READ.key] },
  };

  readonly #logger = new Logger('BrandGet');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandGetDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BrandGetInput,
  ): Promise<Result<BrandGetOutput, BrandGetFailure>> {
    const result = await this.#get(context, input);
    this.#logger.log({
      msg: 'catalog.brand-get',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #get(
    context: CallContext,
    input: BrandGetInput,
  ): Promise<Result<BrandGetOutput, BrandGetFailure>> {
    if (context.actor.kind !== 'authenticated' || context.actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const id = brandIdOf(input?.brandId, 'brandId');
    if (!id.ok) return err({ code: 'brand.not-found' });
    const { market } = context;
    const { brandReader, brandImages } = this.deps;
    const read = await this.deps.unitOfWork.run(
      market,
      async () => {
        const detail = await brandReader.detail(market, id.value);
        if (detail === null) return ok(null);
        const { brand } = detail;
        const stats = (await brandReader.rowStats(market, [brand.id])).get(brand.id);
        const target =
          brand.mergedIntoId === null
            ? null
            : ((await brandReader.byIds(market, [brand.mergedIntoId]))[0] ?? null);
        const pictures = await brandPicturesOf(brandImages, market, brand);
        const spellings = [brand.name, ...detail.aliases];
        const linked =
          detail.aliases.length === 0 ? [] : await brandReader.linkedTexts(market, brand.id);
        const unlinked =
          brand.status === 'active'
            ? await brandReader.openUnlinkedTexts(market, [
                ...new Set(spellings.map(brandNameKey).filter((key) => key !== '')),
              ])
            : [];
        const unbranded =
          brand.status === 'draft'
            ? await this.deps.brands.unbrandedTexts(market, spellings)
            : null;
        return ok({
          detail,
          stats,
          mergedIntoName: target?.name ?? null,
          pictures,
          aliasProducts: detail.aliases.map((alias) => ({
            alias,
            productCount: productsTyping([alias], linked),
          })),
          unlinkedNames: unlinkedNamesOf(unlinked),
          unbrandedProductCount: unbranded === null ? null : productsTyping(spellings, unbranded),
        });
      },
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    if (read.value === null) return err({ code: 'brand.not-found' });
    const { detail, stats, mergedIntoName, pictures } = read.value;
    const { aliasProducts, unlinkedNames, unbrandedProductCount } = read.value;
    const { brand, aliases, archivedAliases, texts, productCount } = detail;
    const sellerId = brand.proposedBySellerId;
    // A name that cannot be read leaves the card without one; it never fails the page.
    const proposedBySellerName =
      sellerId === null
        ? null
        : ((
            await this.deps.sellerNames
              .storeNames(context, [sellerId])
              .catch(() => new Map<Id<'Seller'>, string>())
          ).get(sellerId) ?? null);
    return ok({
      ...viewOf(brand),
      aliases,
      archivedAliases,
      aliasProducts,
      unlinkedNames,
      unbrandedProductCount,
      texts: texts.map((text) => brandTextViewOf(text, brand)),
      translations: brandTranslationCounts(
        brand,
        texts,
        this.deps.policy.locales(market).supported,
      ),
      productCount,
      publishedProductCount: stats?.productCount ?? 0,
      sellerCount: stats?.sellerCount ?? 0,
      logo: pictures.logo,
      header: pictures.header,
      proposedBySellerName,
      mergedIntoName,
    });
  }
}
