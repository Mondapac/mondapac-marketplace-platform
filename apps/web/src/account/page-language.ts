import { PLATFORM_LANGUAGES } from '@mondapac/ui/languages';
import { DEFAULT_LOCALE } from '../i18n/locale.ts';

/**
 * The language of the page a visitor asks for a mail from, as the API takes it: nothing on an English
 * page. A browser that translates the page changes its `lang`, also to a language the platform does not
 * know: that is left out, because the API refuses the whole request for it.
 */
export function pageLanguage(): { readonly language: string } | undefined {
  if (typeof document === 'undefined') return undefined;
  const code = document.documentElement.lang.split('-')[0]!.toLowerCase();
  return code !== DEFAULT_LOCALE && PLATFORM_LANGUAGES.some((language) => language.code === code)
    ? { language: code }
    : undefined;
}
