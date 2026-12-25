import { getLocale } from 'next-intl/server';
import { loadFoodNames } from '../../../src/product/food-facts-source.ts';

export const dynamic = 'force-dynamic';

/**
 * The Market's words for allergens and diets in the buyer's language (`GET
 * catalog/food-vocabulary`), for the assistant's diet basket chips (stage 5). Public, no session,
 * no parameters: nothing of the buyer comes here. A failed read answers 503 (not kept); the widget
 * then shows each code as words and the next card asks again.
 */
export async function GET() {
  const names = await loadFoodNames(await getLocale());
  // A failed read gives no words at all: answer that as a failure nobody keeps, so the next card
  // asks again instead of showing codes for five minutes.
  if (Object.keys(names.allergens).length === 0 && Object.keys(names.diets).length === 0) {
    return Response.json(
      { allergens: {}, diets: {}, groups: {} },
      { status: 503, headers: { 'cache-control': 'no-store' } },
    );
  }
  return Response.json(
    { allergens: names.allergens, diets: names.diets, groups: names.groups ?? {} },
    // The words follow the buyer's language, which can change on the account without any cookie
    // changing, so nobody keeps them (ADR-0068 decision 8); nothing of the buyer is in them.
    { headers: { 'cache-control': 'private, no-store' } },
  );
}
