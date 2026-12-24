import { err, ok } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Clock,
  Id,
  MarketContext,
  Result,
  Temporal,
} from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { MarketLocales } from '../../../../platform/languages/market-locales';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { isBrandSlug, type BrandFocus, type BrandSeo, type BrandState } from '../../domain/brand';
import type { BrandMergeStore } from '../ports/brand-merge.store';
import type { BrandReader } from '../ports/brand.reader';
import { BRAND_MERGE_UNDO_DAYS } from './brand-merge.use-case';

/** How many merges in a row a public address follows (A into B, B into C, ...). */
export const BRAND_REDIRECT_MAX_STEPS = 5;

/** An active brand as the public page shows it. No account, seller or version is exposed. */
export interface PublicBrandPage {
  readonly slug: string;
  readonly name: string;
  /** The short description in {@link summaryLocale}, the text every translation is made from. */
  readonly summary: string | null;
  readonly summaryLocale: string;
  /** Its translations in the Market's published languages; never a draft or turned-off one. */
  readonly texts: readonly { readonly locale: string; readonly summary: string }[];
  /** The search texts, always English; null means the automatic one. */
  readonly seo: BrandSeo;
  readonly originCountry: string | null;
  readonly logoImageId: string | null;
  readonly logoAlt: string | null;
  readonly headerImageId: string | null;
  /** The point of the header picture every crop keeps in view. */
  readonly headerFocus: BrandFocus;
  /** Products published in the request's Market with at least one Offer on sale. */
  readonly productCount: number;
}

/** Where the public page of a merged brand went (brands upgrade PR 2.4). */
export interface PublicBrandRedirect {
  /** The slug of the active brand at the end of the merges. */
  readonly redirectTo: string;
  /** False while an Undo of any of those merges may still bring the address back. */
  readonly permanent: boolean;
}

export type PublicBrandFailure =
  { readonly code: 'brand.not-found' } | { readonly code: 'brand.unavailable' };

export interface PublicBrandDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brandReader: BrandReader;
  readonly merges: BrandMergeStore;
  readonly marketLocales: MarketLocales;
  readonly clock: Clock;
}

/**
 * `public-brand.read` (catalog brand package, B5): the public page of a brand by slug, with the
 * live count of its products in the request's Market. Rule `anonymous`. Only an ACTIVE brand
 * answers with a page: a draft, an archived or an unknown slug is one `brand.not-found`, byte for
 * byte. The slug of a brand that was public and then merged answers where it went instead (brands
 * upgrade PR 2.4): the active brand at the end of at most {@link BRAND_REDIRECT_MAX_STEPS} merges,
 * and whether that is permanent. A proposal that was merged before anyone approved it was never
 * public, so its slug stays `brand.not-found`. The
 * count follows the storefront's own rule for a visible product (published, with an Offer on sale),
 * so it matches what the buyer can open. The answer is the same for every buyer (brands upgrade
 * PR 3.3): it carries the short description in each published language and the site picks one, so
 * the site can share one read. A translation made from an older source text is still given. One
 * read-only unit.
 */
export class PublicBrandQuery extends UseCase<
  { readonly slug: string },
  PublicBrandPage | PublicBrandRedirect,
  PublicBrandFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.public-brand',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PublicBrandDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly slug: string },
  ): Promise<Result<PublicBrandPage | PublicBrandRedirect, PublicBrandFailure>> {
    if (!isBrandSlug(input?.slug)) return err({ code: 'brand.not-found' });
    const { market } = context;
    const read = await this.deps.unitOfWork.run(
      market,
      async () => {
        const live = await this.deps.brandReader.publicBySlug(market, input.slug);
        return ok(live ?? (await this.#redirectOf(market, input.slug)));
      },
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'brand.unavailable' });
    if (read.value === null) return err({ code: 'brand.not-found' });
    if ('redirectTo' in read.value) return ok(read.value);
    const { brand, texts, liveProductCount } = read.value;
    const published = this.deps.marketLocales.published(market);
    return ok({
      slug: brand.slug,
      name: brand.name,
      summary: brand.summary,
      summaryLocale: brand.summaryLocale,
      texts: texts
        .filter(({ locale }) => locale !== brand.summaryLocale && published.includes(locale))
        .map(({ locale, summary }) => ({ locale, summary })),
      seo: {
        title: brand.seo.title,
        description: brand.seo.description,
        noindex: brand.seo.noindex,
      },
      originCountry: brand.originCountry,
      logoImageId: brand.logoImageId,
      logoAlt: brand.logoAlt,
      headerImageId: brand.headerImageId,
      headerFocus: { x: brand.headerFocus.x, y: brand.headerFocus.y },
      productCount: liveProductCount,
    });
  }

  async #redirectOf(market: MarketContext, slug: string): Promise<PublicBrandRedirect | null> {
    let brand: BrandState | undefined =
      (await this.deps.brandReader.mergedBySlug(market, slug)) ?? undefined;
    // Never approved: the address was never public, and a visitor must not learn it existed.
    if (brand === undefined || (brand.proposedBySellerId !== null && brand.approvedBy === null)) {
      return null;
    }
    const now = this.deps.clock.now();
    let permanent = true;
    for (let step = 0; step < BRAND_REDIRECT_MAX_STEPS; step += 1) {
      if (brand.mergedIntoId === null) return null;
      permanent = permanent && (await this.#cannotBeUndone(market, brand.id, now));
      [brand] = await this.deps.brandReader.byIds(market, [brand.mergedIntoId]);
      if (brand === undefined) return null;
      if (brand.status === 'active') return { redirectTo: brand.slug, permanent };
    }
    return null;
  }

  /**
   * Whether the merge of this brand can no longer be undone, so a browser may keep the redirect for
   * good. The brand comes back only when EVERY Market's run is undone, so one run left open past
   * its 30 days settles it. A Market sees only its own run: when it has none, the shared record
   * tells the same while nothing changed it since the merge (version 1: the first Market's run is
   * the only one and still open). Anything less certain stays temporary, which is always safe.
   */
  async #cannotBeUndone(
    market: MarketContext,
    brandId: Id<'Brand'>,
    now: Temporal.Instant,
  ): Promise<boolean> {
    const { merges } = this.deps;
    const merge = await merges.openMergeOf(market, brandId);
    // Merged before merges were recorded (PR 2.1): there is no Undo.
    if (merge === null) return true;
    const run = await merges.runOf(market, merge.id);
    if (run !== null) {
      return run.undoneAt === null && now.epochMilliseconds > run.undoUntil.epochMilliseconds;
    }
    const undoUntil = merge.mergedAt.add({ hours: 24 * BRAND_MERGE_UNDO_DAYS });
    return merge.version === 1 && now.epochMilliseconds > undoUntil.epochMilliseconds;
  }
}
