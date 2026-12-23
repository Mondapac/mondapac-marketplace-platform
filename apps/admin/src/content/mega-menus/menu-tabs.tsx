'use client';

import { Tabs } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { MENUS_PATH } from './menu-types.ts';

export const shownOnPath = (menuId: string): string => `${MENUS_PATH}/${menuId}/shown-on`;

/** The two tabs of one menu, a page each: its items (a draft) and its pages (saved at once). */
export function MenuTabs({
  menuId,
  active,
}: {
  readonly menuId: string;
  readonly active: 'items' | 'shown-on';
}) {
  const t = useTranslations('content.mega-menus.tabs');
  return (
    <Tabs
      label={t('label')}
      activeId={active}
      items={[
        { id: 'items', href: `${MENUS_PATH}/${menuId}`, label: t('items') },
        { id: 'shown-on', href: shownOnPath(menuId), label: t('shown-on') },
      ]}
    />
  );
}
