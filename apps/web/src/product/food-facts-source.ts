import 'server-only';
import { apiGet } from '../storefront/api.ts';
import type { ProductDetail } from '../storefront/types.ts';
import { loadFoodVocabulary } from '../account/food-vocabulary-source.ts';
import { readFoodTexts } from '../account/food-display-source.ts';
import { DEFAULT_LOCALE, languageTag } from '../i18n/locale.ts';
import { productFoodOf, sampleProductFood, type ProductFoodRead } from './food-facts.ts';
import type { FoodNames } from './food-section.tsx';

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

/**
 * Allergen and diet names in the buyer's language, empty when the list cannot be read, and the
 * admin's warning texts when the buyer reads the Market's default language (English; the
 * Translations page gives the others).
 */
export async function loadFoodNames(locale: string): Promise<FoodNames> {
  const [vocabulary, texts] = await Promise.all([
    loadFoodVocabulary(locale),
    languageTag(locale).split('-')[0] === DEFAULT_LOCALE ? readFoodTexts() : Promise.resolve({}),
  ]);
  if (vocabulary === null) return { allergens: {}, diets: {}, texts };
  return {
    allergens: Object.fromEntries(vocabulary.allergens.map((word) => [word.code, word.name])),
    diets: Object.fromEntries(vocabulary.diets.map((word) => [word.code, word.name])),
    groups: Object.fromEntries(vocabulary.groups.map((group) => [group.code, group.members])),
    texts,
  };
}

/**
 * The facts of the cart's Offers (`GET catalog/food-facts`, DA4 cart warning), in the API's own
 * shape so the browser checks it with the same parser. The sample's facts while the API is off;
 * null when the read fails (the cart then says it cannot check).
 */
export async function loadOffersFood(offerIds: readonly string[]): Promise<unknown> {
  const read = await apiGet<unknown>(
    `catalog/food-facts?offerIds=${offerIds.map(encodeURIComponent).join(',')}`,
  );
  if (read.kind === 'ok') return read.body;
  if (read.kind === 'failed') return null;
  // The sample: an Offer id is the product id, or `<product>:<seller>`. (The sample store has no
  // saved preferences, so the cart shows nothing from it; kept for the route's own answer.)
  const offers: { offerId: string; facts: unknown }[] = [];
  for (const id of offerIds) {
    const sample = sampleProductFood(id.split(':')[0] ?? id, [id]);
    if (sample.kind !== 'shown') continue;
    const facts = sample.food.offers[id.toLowerCase()];
    if (facts !== undefined) offers.push({ offerId: id, facts });
  }
  return { shown: true, offers, products: [] };
}
