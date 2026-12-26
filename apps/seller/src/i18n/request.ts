import { getRequestConfig } from 'next-intl/server';
import { cookies } from 'next/headers';
import { readSellerZone } from '../server/seller-zone.ts';
import { readPanelLanguage } from './panel-language.ts';

// The language is the user's own (panel-language.ts); English is shown in the Market's locale
// (PANEL_LOCALE, ADR-0033 decision 10). The time zone is the signed-in seller's own working zone,
// read once per request; UTC when there is no session or the read fails, so a page never shows a
// time in the server's or browser's zone.
export default getRequestConfig(async () => {
  const jar = await cookies();
  const signedIn = jar.getAll().some((c) => c.name.startsWith('__Host-session-seller-'));
  const [zone, language] = await Promise.all([
    signedIn ? readSellerZone() : null,
    readPanelLanguage(),
  ]);
  return {
    locale: language.locale,
    timeZone: zone ?? 'UTC',
    messages: language.messages,
  };
});
