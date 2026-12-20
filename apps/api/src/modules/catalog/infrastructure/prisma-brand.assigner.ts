import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { BrandAssigner } from '../application/ports/brand-assigner';
import { BRAND_NAME_MAX, brandNameKey, isBrandSlug, tidyBrandName } from '../domain/brand';

/**
 * {@link BrandAssigner} on `catalog.brands`, `brand_aliases` and `catalog.products.brand_id`. The
 * lookups read brand rows (exempt from the market scope); the one write is a single `updateMany` of
 * the product row of the unit's Market. A trigger in the database refuses a `brand_id` that names
 * no brand.
 */
export class PrismaBrandAssigner implements BrandAssigner {
  constructor(private readonly prisma: PrismaService) {}

  async assignFromPublished(
    market: MarketContext,
    productId: Id<'Product'>,
    brandValue: string | null,
  ): Promise<void> {
    const brandId = brandValue === null ? null : await this.#resolve(market, brandValue);
    const text = brandTextOf(brandValue);
    await this.prisma.tx(market).catalogProduct.updateMany({
      where: { marketId: market.marketId, id: productId },
      data: {
        brandId,
        brandText: text?.text ?? null,
        brandTextKey: text?.key ?? null,
      },
    });
  }

  /** The id of the active brand a value names, or null. See {@link BrandAssigner}. */
  #resolve(market: MarketContext, value: string): Promise<string | null> {
    return resolveActiveBrandId(this.prisma, market, value);
  }
}

/**
 * The tidy published text and its near-duplicate key, as `products.brand_text` and
 * `brand_text_key` store them (brands v2 phase 3, the Unlinked names list); null when there is no
 * text, it is longer than a brand name may be, or it has no letter or digit.
 */
export function brandTextOf(
  value: string | null,
): { readonly text: string; readonly key: string } | null {
  if (value === null) return null;
  const text = tidyBrandName(value);
  if (text === '' || text.length > BRAND_NAME_MAX) return null;
  const key = brandNameKey(text);
  return key === '' ? null : { text, key };
}

/**
 * The id of the active brand a value names by the publish rule of {@link BrandAssigner}, or null:
 * exact name, slug, name apart from case when exactly one brand has it, then alias apart from case.
 * The Brand field of the product form (brands v2 phase 4) shows the same answer before publishing.
 */
export async function resolveActiveBrandId(
  prisma: PrismaService,
  market: MarketContext,
  value: string,
): Promise<string | null> {
  const name = tidyBrandName(value);
  if (name === '' || name.length > BRAND_NAME_MAX) return null;
  const tx = prisma.tx(market);

  const exact = await tx.catalogBrand.findFirst({
    where: { status: 'active', name },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  if (exact !== null) return exact.id;

  if (isBrandSlug(name)) {
    const bySlug = await tx.catalogBrand.findFirst({
      where: { status: 'active', slug: name },
      select: { id: true },
    });
    if (bySlug !== null) return bySlug.id;
  }

  // Without regard to case: only when one brand has the spelling. Two (the migration keeps
  // "Acme" and "ACME" apart until an admin merges them) cannot be told apart from a lower-case
  // value, so the value stays unresolved.
  const insensitive = await tx.catalogBrand.findMany({
    where: { status: 'active', name: { equals: name, mode: 'insensitive' } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: 2,
    select: { id: true },
  });
  if (insensitive.length === 1) return insensitive[0]!.id;
  if (insensitive.length > 1) return null;

  const alias = await tx.catalogBrandAlias.findFirst({
    where: { alias: { equals: name, mode: 'insensitive' }, brand: { status: 'active' } },
    select: { brandId: true },
  });
  return alias === null ? null : alias.brandId;
}
