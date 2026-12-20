import 'server-only';
import { apiGet } from '../storefront/api.ts';
import { foodTextsOf, type FoodTexts } from '../product/food-texts.ts';

/**
 * Whether the Market shows buyers diet and allergen data and the Food preferences page
 * (`GET settings/public/food-display`, the admin's Food data switch, off by default). True in the
 * sample store (API_BASE_URL empty); false when the read fails or the answer is not one, so the
 * page stays hidden on any doubt.
 */
export async function readFoodDisplay(): Promise<boolean> {
  const read = await apiGet<unknown>('settings/public/food-display');
  if (read.kind === 'off') return true;
  return read.kind === 'ok' && foodDisplayOf(read.body);
}

/** The switch from the API's answer: only `{ enabled: true }` shows the data. */
export function foodDisplayOf(body: unknown): boolean {
  return (
    typeof body === 'object' &&
    body !== null &&
    (body as { readonly enabled?: unknown }).enabled === true
  );
}

/**
 * The admin's buyer warning texts (`texts` of the same answer, sent only while the switch is on;
 * Food data › Buyer warning texts). None in the sample store or when the read fails: the site's
 * own texts show.
 */
export async function readFoodTexts(): Promise<FoodTexts> {
  const read = await apiGet<unknown>('settings/public/food-display');
  if (read.kind !== 'ok' || typeof read.body !== 'object' || read.body === null) return {};
  return foodTextsOf((read.body as { readonly texts?: unknown }).texts);
}
