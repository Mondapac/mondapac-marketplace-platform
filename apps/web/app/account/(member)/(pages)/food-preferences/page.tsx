import { getLocale } from 'next-intl/server';
import { FoodPreferencesPage } from '../../../../../src/account/food-preferences.tsx';
import { loadFoodVocabulary } from '../../../../../src/account/food-vocabulary-source.ts';
import { accountMetadata } from '../../../../../src/seo/metadata.ts';

export const generateMetadata = () => accountMetadata('food', '/account/food-preferences');

export default async function AccountFoodPreferencesPage() {
  const vocabulary = await loadFoodVocabulary(await getLocale());
  return <FoodPreferencesPage vocabulary={vocabulary} />;
}
