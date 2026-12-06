'use client';

import { useTranslations } from 'next-intl';
import type { QuickTag } from './reviews-model.ts';

/** The quick tags of one review (reviews v2 phase 3), as a short list of plain labels. */
export function TagList({ tags }: { readonly tags: readonly QuickTag[] }) {
  const t = useTranslations('reviews');
  return (
    <ul className="rv-tags" aria-label={t('tags-label')}>
      {tags.map((tag) => (
        <li key={tag}>{t(`tag.${tag}`)}</li>
      ))}
    </ul>
  );
}
