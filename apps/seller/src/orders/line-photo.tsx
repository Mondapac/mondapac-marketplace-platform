'use client';

import { PhotoZoom } from '@mondapac/ui';
import { useTranslations } from 'next-intl';

/**
 * A line's photo on the order page: a button that opens the medium size in a modal, or the plain
 * package tile when there is no photo (the shared PhotoZoom).
 */
export function LinePhoto({
  thumb,
  medium,
  name,
}: {
  readonly thumb: string | null;
  readonly medium: string | null;
  readonly name: string;
}) {
  const t = useTranslations('orders.line');
  return (
    <PhotoZoom
      thumb={thumb}
      medium={medium}
      name={name}
      openLabel={t('photo-open', { name })}
      closeLabel={t('photo-close')}
      failedText={t('photo-failed')}
    />
  );
}
