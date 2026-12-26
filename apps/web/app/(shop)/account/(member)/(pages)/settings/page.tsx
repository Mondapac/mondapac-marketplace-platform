import { cookies } from 'next/headers';
import { readFoodDisplay } from '../../../../../../src/account/food-display-source.ts';
import { AccountSettings } from '../../../../../../src/account/settings.tsx';
import {
  PALETTE_COOKIE,
  TEXT_SIZE_COOKIE,
  paletteOf,
  textSizeOf,
} from '../../../../../../src/preferences/preferences.ts';
import { readPublishedLocales } from '../../../../../../src/i18n/catalogue-source.ts';
import { readKeptLocale } from '../../../../../../src/i18n/profile-locale.ts';
import { accountMetadata } from '../../../../../../src/seo/metadata.ts';

export const generateMetadata = () => accountMetadata('settings', '/account/settings');

export default async function AccountSettingsPage() {
  const jar = await cookies();
  const [languages, foodPreferences] = await Promise.all([
    readPublishedLocales(),
    readFoodDisplay(),
  ]);
  return (
    <AccountSettings
      palette={paletteOf(jar.get(PALETTE_COOKIE)?.value)}
      textSize={textSizeOf(jar.get(TEXT_SIZE_COOKIE)?.value)}
      languages={languages}
      language={await readKeptLocale()}
      foodPreferences={foodPreferences}
    />
  );
}
