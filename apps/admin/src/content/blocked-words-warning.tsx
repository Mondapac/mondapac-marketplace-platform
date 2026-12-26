'use client';

import { Banner } from '@mondapac/ui';
import { useTranslations } from 'next-intl';

/**
 * The warning of unified blocked words, phase 5 (owner decision Q2): a text written for the site
 * holds a word of the Blocked words list. Saving is allowed; the editor only says where. `places`
 * are the labels of the fields (never the text or the word). Nothing shows for an empty list.
 */
export function BlockedWordsWarning({ places }: { readonly places: readonly string[] }) {
  const t = useTranslations('content.blocked-words-warning');
  if (places.length === 0) return null;
  return (
    <Banner tone="attention" title={t('title')}>
      <p>{t('body')}</p>
      <ul className="mt-1 list-disc ps-5">
        {places.map((place) => (
          <li key={place}>{place}</li>
        ))}
      </ul>
    </Banner>
  );
}

/** The key of a popup or slide field path in `content.blocked-words-warning.field`. */
export const fieldKeyOf = (path: string): string =>
  path
    .replace(/^content\./u, '')
    .replace(/\[\d+\]$/u, '')
    // The description of a sign-up form's pictures, in any language.
    .replace(/^art\.byLanguage\.[^.]+/u, 'art')
    .replace('.', '-');
