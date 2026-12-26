'use client';

import { KitWordsProvider, type KitWords } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useMemo, type ReactNode } from 'react';

/** The kit's own few words ("On", "Loading…") in the panel's language. */
export function PanelKitWords({ children }: { readonly children: ReactNode }) {
  const t = useTranslations('panel.words');
  const words = useMemo<KitWords>(
    () => ({
      on: t('on'),
      off: t('off'),
      loading: t('loading'),
      unsaved: t('unsaved'),
      scrollTabs: { left: t('scroll-left'), right: t('scroll-right') },
      change: { good: t('better'), bad: t('worse'), neutral: t('neutral') },
      noFigure: t('no-figure'),
      select: {
        search: t('select.search'),
        noResults: t('select.no-results'),
        loading: t('loading'),
        retry: t('select.retry'),
        remove: (name) => t('select.remove', { name }),
        limitReached: (max) => t('select.limit-reached', { max }),
        none: t('select.none'),
      },
    }),
    [t],
  );
  return <KitWordsProvider words={words}>{children}</KitWordsProvider>;
}
