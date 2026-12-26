import { notFound } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { FoodPreferencesPage } from '../../../../../../src/account/food-preferences.tsx';
import { readFoodDisplay } from '../../../../../../src/account/food-display-source.ts';
import { loadFoodVocabulary } from '../../../../../../src/account/food-vocabulary-source.ts';
import { accountMetadata } from '../../../../../../src/seo/metadata.ts';

export const generateMetadata = () => accountMetadata('food', '/account/food-preferences');

/** Shown only while the Market's Food data switch is on (admin Settings > Food & diet). */
export default async function AccountFoodPreferencesPage() {
  if (!(await readFoodDisplay())) notFound();
  const vocabulary = await loadFoodVocabulary(await getLocale());
  return <FoodPreferencesPage vocabulary={vocabulary} />;
}
