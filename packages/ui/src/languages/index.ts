// The platform's languages for the buyer site and the panels: names, direction, `lang` value and font
// (ADR-0068 decision 2). Data only, with no React and no CSS, so a server file may import it too.
// Which of them a Market offers, and where, comes from the API; this list never says "published".
import { PLATFORM_LANGUAGES, type PlatformLanguage } from './registry.generated.ts';

export {
  PLATFORM_LANGUAGES,
  type PlatformLanguage,
  type PlatformLanguageCode,
  type PlatformLanguageFont,
} from './registry.generated.ts';

/**
 * The language chosen in this browser for a panel: a bare code, never a security value. Not set means
 * English. It decides the pages before sign-in, and the panel of a user without a language of their own.
 */
export const LANGUAGE_COOKIE = 'mp-language';

/** The entry of a bare language code, or null for a code the platform is not ready for. */
export function platformLanguage(code: unknown): PlatformLanguage | null {
  return PLATFORM_LANGUAGES.find((entry) => entry.code === code) ?? null;
}
