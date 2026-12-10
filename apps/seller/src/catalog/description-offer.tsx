'use client';

import { Banner } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { DescriptionOffer } from './types.ts';

/**
 * The description with the retired Description detail's text in place when it is empty (core group
 * phase 3, offer `fill`); the seller checks it and saves.
 */
export function withDescriptionOffer(
  description: string,
  offers: readonly DescriptionOffer[],
  locale: string,
): string {
  const offer = offers.find((item) => item.locale === locale && item.kind === 'fill');
  return offer !== undefined && description.trim() === '' ? offer.text : description;
}

/**
 * The note under the description about the retired Description detail (core group phase 3): a hint
 * while the text moved in is unchanged, or the other text when both were filled, so the seller
 * decides what to keep. Plain text only.
 */
export function DescriptionOfferNote({
  offers,
  locale,
  current,
}: {
  readonly offers: readonly DescriptionOffer[];
  readonly locale: string;
  readonly current: string;
}) {
  const t = useTranslations('catalog.edit.description-offer');
  const offer = offers.find((item) => item.locale === locale);
  if (offer === undefined) return null;
  if (offer.kind === 'fill') {
    return current === offer.text ? <p className="text-sm text-fg-muted">{t('moved')}</p> : null;
  }
  return (
    <Banner tone="info" title={t('differs-title')}>
      <p>{t('differs-body')}</p>
      <p className="mt-2 whitespace-pre-line border-s-2 border-border ps-3 text-fg-muted">
        {offer.text}
      </p>
    </Banner>
  );
}
