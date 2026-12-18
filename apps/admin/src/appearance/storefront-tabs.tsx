'use client';

import { Tabs } from '@mondapac/ui';
import { useTranslations } from 'next-intl';

/** The tabs of Settings > Storefront. A later tab adds its entry here and its own route. */
export const STOREFRONT_TABS = [
  { id: 'appearance', href: '/settings/storefront/appearance' },
  { id: 'listings', href: '/settings/storefront/listings' },
  { id: 'seo', href: '/settings/storefront/seo' },
  { id: 'social-media', href: '/settings/storefront/social-media' },
];

/** The tab row of the Storefront settings page; Appearance is the first tab, Product listings the second. */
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
