import { getRequestConfig } from 'next-intl/server';
import { readPublishedLocales } from './catalogue-source.ts';
import { intlLocale, resolveLocale } from './locale.ts';
import { loadMessages } from './messages.ts';
import { readProfileLocale } from './profile-locale.ts';

// English for everyone until a Market publishes another language (ADR-0002); see ./locale.ts. The
// published list and the catalogue come from the API with a few seconds' time to live, and any
// failure reads in English (./catalogue-source.ts).
export default getRequestConfig(async () => {
  const published = await readPublishedLocales();
  const locale = resolveLocale(await readProfileLocale(published), published);
  return {
    locale: intlLocale(locale),
    timeZone: 'UTC',
    messages: await loadMessages(locale),
  };
});
