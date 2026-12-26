'use client';

import { useLocale, useTranslations } from 'next-intl';
import { OWN_AMOUNTS_HREF } from '../free-delivery-list/types.ts';
import { formatMinor } from '../wallet/money.ts';
import type { AreaFreeDelivery } from './area-free-delivery.ts';

/** The amount of one area, its own or the default, with the link to where it is changed. */
export function FreeDeliveryCell({
  saved,
  code,
  name,
}: {
  readonly saved: AreaFreeDelivery;
  readonly code: string;
  readonly name: string;
}) {
  const t = useTranslations('serviceAreas.free-delivery');
  const locale = useLocale();
  if (saved.perSeller) {
    return (
      <a className="text-link underline" href={OWN_AMOUNTS_HREF.sellers}>
        {t('per-seller')}
      </a>
    );
  }
  const own = Object.hasOwn(saved.own, code) ? saved.own[code] : undefined;
  const amount = formatMinor(own ?? saved.defaultMinor, saved.currency, locale);
  return (
    <span className="inline-flex flex-col items-end sm:rtl:items-start">
      <a
        className="text-link underline"
        href={OWN_AMOUNTS_HREF.areas}
        aria-label={t('open', { amount, name })}
      >
        {amount}
      </a>
      <span className="text-fg-muted">{t(own === undefined ? 'default' : 'own')}</span>
    </span>
  );
}
