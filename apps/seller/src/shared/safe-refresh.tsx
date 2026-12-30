'use client';

import { SafeRefresh as Safe, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import type { ReactNode } from 'react';

/** Keeps what was typed when the panel refreshes in a tab from before a release. */
export function SafeRefresh({ children }: { readonly children: ReactNode }) {
  const t = useTranslations('route.out-of-date');
  return (
    <Safe
      router={AppRouterContext}
      buildId={process.env.NEXT_PUBLIC_BUILD_ID ?? ''}
      onHeld={() =>
        toast.warning(t('message'), {
          id: 'page-out-of-date',
          title: t('title'),
          duration: Infinity,
          action: { label: t('reload'), onClick: () => window.location.reload() },
        })
      }
    >
      {children}
    </Safe>
  );
}
