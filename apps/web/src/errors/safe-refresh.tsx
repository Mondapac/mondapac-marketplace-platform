'use client';

import { SafeRefresh as Safe } from '@mondapac/ui/safe-refresh';
import { useTranslations } from 'next-intl';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { useState, type ReactNode } from 'react';
import { Icon } from '../icons/icon.tsx';

/** Keeps what the buyer typed when the site refreshes in a tab from before a release, and says so. */
export function SafeRefresh({ children }: { readonly children: ReactNode }) {
  const t = useTranslations('errors');
  const [held, setHeld] = useState(false);
  return (
    <Safe
      router={AppRouterContext}
      buildId={process.env.NEXT_PUBLIC_BUILD_ID ?? ''}
      onHeld={() => setHeld(true)}
    >
      {children}
      {held ? (
        <div className="er-ban er-old" role="status">
          <Icon name="warn" />
          <div>
            <b>{t('out-of-date-title')}</b>
            {t('out-of-date')}
          </div>
          <button className="btn ghost" type="button" onClick={() => window.location.reload()}>
            {t('reload')}
          </button>
          {/* It may cover the very text to copy. */}
          <button className="btn ghost" type="button" onClick={() => setHeld(false)}>
            {t('hide')}
          </button>
        </div>
      ) : null}
    </Safe>
  );
}
