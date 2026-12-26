import type { useTranslations } from 'next-intl';
import { listText, partsText } from '../shared/intl.ts';

/** A translated label for a code, or the code itself when the panel has no text for it yet. */
export function labelOr(
  t: ReturnType<typeof useTranslations>,
  key: string,
  fallback: string,
): string {
  // messages: by caller
  return t.has(key) ? t(key) : fallback;
}

/**
 * The signals of a review, one label each. A blocked word names its categories (unified blocked
 * words phase 4): "Blocked word · Political". `t` reads the `signal.<code>` keys.
 */
export function signalLabels(
  t: ReturnType<typeof useTranslations>,
  locale: string,
  review: {
    readonly signalCodes: readonly string[];
    readonly blockedWordCategories?: readonly string[];
  },
): string {
  const categories = review.blockedWordCategories ?? [];
  return listText(
    review.signalCodes.map((code) => {
      const label = labelOr(t, `signal.${code}`, code);
      return code === 'profanity' && categories.length > 0
        ? partsText([label, listText(categories, locale)], locale)
        : label;
    }),
    locale,
  );
}
