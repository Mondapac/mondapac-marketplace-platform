import 'server-only';
import { apiGet } from '../storefront/api.ts';
import type { ProductDetail } from '../storefront/types.ts';
import { productFoodOf, sampleProductFood, type ProductFoodRead } from './food-facts.ts';

/** The most Offers one read asks (the API's limit). */
const MAX_OFFERS = 50;

/** Every Offer the page can show: the default Variant's and each Variant's, each once. */
export function pageOfferIds(product: ProductDetail): readonly string[] {
  const all = [...product.offers, ...(product.variants?.flatMap((v) => v.offers) ?? [])];
  return [...new Set(all.map((offer) => offer.id))].slice(0, MAX_OFFERS);
}

/**
 * The diet and allergen facts of a product page (`GET catalog/food-facts?offerIds=`, public, DA4).
 * `hidden` while the Market's buyer display switch is off; `unavailable` when the read fails or the
 * answer is malformed (the page then asks the buyer to check the label); the sample while the API
 * is off. Never throws: the page renders without the section rather than fail.
 */
export async function loadProductFood(product: ProductDetail): Promise<ProductFoodRead> {
  const offerIds = pageOfferIds(product);
  if (offerIds.length === 0) return { kind: 'hidden' };
  const read = await apiGet<unknown>(
    `catalog/food-facts?offerIds=${offerIds.map(encodeURIComponent).join(',')}`,
  );
  if (read.kind === 'off') return sampleProductFood(product.id, offerIds);
  if (read.kind === 'failed') return { kind: 'unavailable' };
  return productFoodOf(read.body, product.id, offerIds);
}
