'use client';

import { Tabs } from '@mondapac/ui';
import { useTranslations } from 'next-intl';

/** The tabs of the Appearance page (Settings › Storefront › Appearance). */
export const STOREFRONT_TABS = [
  { id: 'appearance', href: '/settings/storefront/appearance' },
  { id: 'listings', href: '/settings/storefront/listings' },
];

/**
 * The tab row of the Appearance page: Appearance and Product listings. SEO and Social media are
 * pages of their own in the Storefront settings group, without this row.
 */
export function StorefrontTabs({ active }: { readonly active: string }) {
  const t = useTranslations('storefront-settings.tabs');
  return (
    <Tabs
      label={t('label')}
      activeId={active}
      items={STOREFRONT_TABS.map((tab) => ({ id: tab.id, label: t(tab.id), href: tab.href }))}
    />
  );
}
