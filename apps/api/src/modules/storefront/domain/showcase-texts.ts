import { SUBTITLE_MAX, TITLE_MAX, type ShowcaseConfig } from './showcases';

// The translation of a showcase's own words (showcases phase 2, design v5 section 5). The admin's
// own title, subtitle and fallback title are English; each becomes a translatable text of the
// languages module under `showcase.<id>.`, like the footer's and the information pages' texts. An
// automatic title (null) has no text: the buyer site words it from its own translated catalogue.
// One set of texts serves every page the showcase is on.

/** The keys of one showcase's texts, after its prefix. */
export const SHOWCASE_TEXT_KEYS = {
  title: 'title',
  subtitle: 'subtitle',
  fallbackTitle: 'fallback-title',
} as const;

/** `showcase.<id>.`: where the languages module keeps one showcase's texts. */
export const showcaseTextPrefix = (showcaseId: string): string => `showcase.${showcaseId}.`;

/**
 * The texts a showcase's settings ask a translator for: its own title, subtitle and fallback
 * title, each that is set. Automatic titles have none.
 */
export function showcaseTextsOf(
  showcaseId: string,
  config: ShowcaseConfig,
): { key: string; english: string }[] {
  const prefix = showcaseTextPrefix(showcaseId);
  const texts: { key: string; english: string }[] = [];
  if (config.title !== null) {
    texts.push({ key: `${prefix}${SHOWCASE_TEXT_KEYS.title}`, english: config.title });
  }
  if (config.subtitle !== null) {
    texts.push({ key: `${prefix}${SHOWCASE_TEXT_KEYS.subtitle}`, english: config.subtitle });
  }
  const fallbackTitle = config.fallback?.title ?? null;
  if (fallbackTitle !== null) {
    texts.push({ key: `${prefix}${SHOWCASE_TEXT_KEYS.fallbackTitle}`, english: fallbackTitle });
  }
  return texts;
}

/**
 * The Reviewed texts of one showcase in a buyer's language (absent where not Reviewed: the
 * English shows), read from the texts of a page's showcases by key.
 */
export interface ShowcaseTranslatedTexts {
  readonly language: string;
  readonly title?: string;
  readonly subtitle?: string;
  readonly fallbackTitle?: string;
}

/**
 * The longest translation a buyer is served, as a multiple of the English limit: a translation may
 * run longer than its English, but the store's own limit (25,000) is far beyond a title's place on
 * the page, so a longer one is not served and buyers see the English (review of PR 2038, Hassan).
 */
export const TRANSLATION_LENGTH_FACTOR = 2;

/**
 * The texts of one showcase among the Reviewed texts read for a page, or null when none of its
 * own texts is translated. A translation of a text the live version no longer shows (an English
 * that is not set) is never served: only a set title, subtitle or fallback title is replaced.
 */
export function translatedShowcaseTexts(
  showcaseId: string,
  config: ShowcaseConfig,
  language: string,
  texts: Readonly<Record<string, string>>,
): ShowcaseTranslatedTexts | null {
  const prefix = showcaseTextPrefix(showcaseId);
  const pick = (english: string | null, key: string, max: number): string | undefined => {
    if (english === null) return undefined;
    const text = texts[`${prefix}${key}`];
    return typeof text === 'string' &&
      text.trim() !== '' &&
      Array.from(text).length <= max * TRANSLATION_LENGTH_FACTOR
      ? text
      : undefined;
  };
  const title = pick(config.title, SHOWCASE_TEXT_KEYS.title, TITLE_MAX);
  const subtitle = pick(config.subtitle, SHOWCASE_TEXT_KEYS.subtitle, SUBTITLE_MAX);
  const fallbackTitle = pick(
    config.fallback?.title ?? null,
    SHOWCASE_TEXT_KEYS.fallbackTitle,
    TITLE_MAX,
  );
  if (title === undefined && subtitle === undefined && fallbackTitle === undefined) return null;
  return {
    language,
    ...(title !== undefined ? { title } : {}),
    ...(subtitle !== undefined ? { subtitle } : {}),
    ...(fallbackTitle !== undefined ? { fallbackTitle } : {}),
  };
}
