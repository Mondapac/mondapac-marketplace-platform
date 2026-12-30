'use client';

import { SafeRefresh as Safe } from '@mondapac/ui/safe-refresh';
import { useTranslations } from 'next-intl';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { useRef, useState, type ReactNode } from 'react';
import { Icon } from '../icons/icon.tsx';

/** Keeps what the buyer typed when the site refreshes in a tab from before a release, and says so. */
export function SafeRefresh({ children }: { readonly children: ReactNode }) {
  const t = useTranslations('errors');
  const [held, setHeld] = useState(false);
  // Where the buyer was, so Hide gives the keyboard back.
  const from = useRef<Element | null>(null);
  const hide = () => {
    setHeld(false);
    if (from.current instanceof HTMLElement) from.current.focus({ preventScroll: true });
  };
  return (
    <Safe
      router={AppRouterContext}
      buildId={process.env.NEXT_PUBLIC_BUILD_ID ?? ''}
      onHeld={() => {
        if (!held) from.current = document.activeElement;
        setHeld(true);
      }}
    >
      {/* Always there and before the page: a screen reader hears the notice arrive, and Tab finds it. */}
      <div
        role="status"
        className="er-old"
        onFocus={({ currentTarget, relatedTarget }) => {
          if (relatedTarget && !currentTarget.contains(relatedTarget)) from.current = relatedTarget;
        }}
      >
        {held ? (
          <div className="er-ban">
            <Icon name="warn" />
            <div>
              <b>{t('out-of-date-title')}</b>
              {t('out-of-date')}
            </div>
            <button className="btn ghost" type="button" onClick={() => window.location.reload()}>
              {t('reload')}
            </button>
            {/* It may cover the very text to copy. */}
            <button className="btn ghost" type="button" onClick={hide}>
              {t('hide')}
            </button>
          </div>
        ) : null}
      </div>
      {children}
    </Safe>
  );
}
