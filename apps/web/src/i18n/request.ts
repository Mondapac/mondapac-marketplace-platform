import { getRequestConfig } from 'next-intl/server';
import { readPublishedLocales } from './catalogue-source.ts';
import { intlLocale, resolveLocale } from './locale.ts';
import { loadMessages, previewMessages } from './messages.ts';
import { readPreview } from './preview-source.ts';
import { readProfileLocale } from './profile-locale.ts';

// English for everyone until a Market publishes another language (ADR-0002); see ./locale.ts. The
// published list and the catalogue come from the API with a few seconds' time to live, and any
// failure reads in English (./catalogue-source.ts).
//
// A staff preview (a cookie the API still confirms, ./preview-source.ts) shows its language and the
// saved texts of every status instead; it changes nothing else.
export default getRequestConfig(async () => {
  const preview = await readPreview();
  if (preview !== null) {
    return {
      locale: intlLocale(preview.language),
      timeZone: 'UTC',
      messages: previewMessages(preview.messages),
    };
  }
  const published = await readPublishedLocales();
  const locale = resolveLocale(await readProfileLocale(published), published);
  return {
    locale: intlLocale(locale),
    timeZone: 'UTC',
    messages: await loadMessages(locale),
  };
});
