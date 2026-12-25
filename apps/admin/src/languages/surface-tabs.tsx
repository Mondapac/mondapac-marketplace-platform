'use client';

import { Tabs } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { LANGUAGE_SURFACES, surfaceHref, type LanguageSurface } from './types.ts';

/** The three places one language is published on; each is a page of its own. */
export function SurfaceTabs({
  code,
  active,
}: {
  readonly code: string;
  readonly active: LanguageSurface;
}) {
  const t = useTranslations('languages.surface');
  return (
    <Tabs
      label={t('label')}
      activeId={active}
      items={LANGUAGE_SURFACES.map((surface) => ({
        id: surface,
        label: t(surface),
        href: surfaceHref(code, surface),
      }))}
    />
  );
}
