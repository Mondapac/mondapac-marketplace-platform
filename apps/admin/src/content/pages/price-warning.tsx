'use client';

import { Banner } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { PageDetail } from './page-types.ts';

/**
 * The warning of a page that shows plans when its own texts state a price or a percentage: the
 * number stays as typed when the plan changes (membership plan section 13). Publishing is allowed;
 * `placeOf` words where each text is, never the text itself.
 */
export function PriceWarning({
  fields,
  placeOf,
}: {
  readonly fields: PageDetail['priceFields'];
  readonly placeOf: (field: NonNullable<PageDetail['priceFields']>[number]) => string;
}) {
  const t = useTranslations('content.pages.editor.plans');
  if (fields === undefined || fields.length === 0) return null;
  return (
    <Banner tone="attention" title={t('price-title')}>
      <p>{t('price-body')}</p>
      <ul className="mt-1 list-disc ps-5">
        {fields.map((field) => (
          <li key={`${field.placementId}:${field.path}`}>{placeOf(field)}</li>
        ))}
      </ul>
    </Banner>
  );
}
