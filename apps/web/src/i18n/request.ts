import { getRequestConfig } from 'next-intl/server';
import { cookies, headers } from 'next/headers';
import { loadLook } from '../preferences/appearance-source.ts';
import { storefrontApiConfig, storefrontHostFor } from '../storefront/config.ts';
import { POPUP_LANGUAGE_HEADER } from '../popup/preview-path.ts';
import { readPublishedLocales } from './catalogue-source.ts';
import { LANGUAGE_COOKIE, languageChoiceOf, offeredLanguages } from './language-choice.ts';
import { requestLocale, resolveLocale } from './locale.ts';
import { loadMessages, previewMessages } from './messages.ts';
import { readPreview } from './preview-source.ts';
import { readProfileLocale } from './profile-locale.ts';

/** The language a guest picked in the header, or null; the cookie is input, so both lists decide. */
async function readChosenLocale(published: readonly string[]): Promise<string | null> {
  if (published.length <= 1) return null;
  const choice = languageChoiceOf((await cookies()).get(LANGUAGE_COOKIE)?.value);
  if (choice === null) return null;
  const { headerLanguages } = await loadLook();
  return offeredLanguages(headerLanguages, published).includes(choice) ? choice : null;
}

// English for everyone until a Market publishes another language (ADR-0002); see ./locale.ts. The
// published list and the catalogue come from the API with a few seconds' time to live, and any
// failure reads in English (./catalogue-source.ts).
//
// A staff preview (a cookie the API still confirms, ./preview-source.ts) shows its language and the
// saved texts of every status instead; it changes nothing else.
//
// A popup preview (popup upgrade PR 4.3) reads in the language its address names, when that one is
// Published: only what buyers can read already. The proxy alone sets the header.
//
// A buyer's account language wins. Without one, the language picked in the store header counts while
// the admin still offers it there; a published language that was unticked reads in English again.
export default getRequestConfig(async () => {
  const incoming = await headers();
  const popupLanguage = incoming.get(POPUP_LANGUAGE_HEADER);
  // A Market's code is its country's (loadCheckout reads it so too): dates are written its way.
  const config = storefrontApiConfig();
  const region =
    config === null ? undefined : storefrontHostFor(config, incoming.get('host'))?.marketId;
  const preview = popupLanguage === null ? await readPreview() : null;
  if (preview !== null) {
    return {
      locale: requestLocale(preview.language, region),
      timeZone: 'UTC',
      messages: previewMessages(preview.messages),
    };
  }
  const published = await readPublishedLocales();
  const locale = resolveLocale(
    popupLanguage ?? (await readProfileLocale(published)) ?? (await readChosenLocale(published)),
    published,
  );
  return {
    locale: requestLocale(locale, region),
    timeZone: 'UTC',
    messages: await loadMessages(locale),
  };
});
