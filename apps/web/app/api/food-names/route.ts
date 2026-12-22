import { getLocale } from 'next-intl/server';
import { loadFoodNames } from '../../../src/product/food-facts-source.ts';

export const dynamic = 'force-dynamic';

/**
 * The Market's words for allergens and diets in the buyer's language (`GET
 * catalog/food-vocabulary`), for the assistant's diet basket chips (stage 5). Public, no session,
 * no parameters: nothing of the buyer comes here. A failed read answers empty words; the widget
 * then shows each code as words.
 */
export async function GET() {
  const names = await loadFoodNames(await getLocale());
  return Response.json(
    { allergens: names.allergens, diets: names.diets, groups: names.groups ?? {} },
    // The words follow the buyer's locale cookie, so only the buyer's own browser keeps them, for
    // five minutes; nothing of the buyer is in them.
    { headers: { 'cache-control': 'private, max-age=300', vary: 'cookie' } },
  );
}
