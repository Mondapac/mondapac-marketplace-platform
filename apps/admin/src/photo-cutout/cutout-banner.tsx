'use client';

import { Banner } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { usePoll } from '../security-centre/parts.tsx';
import {
  CUTOUT_BANNER_POLL_MS,
  PHOTO_CUTOUT_PATH,
  PHOTO_STUDIO_HREF,
  photoCutoutOf,
  type PhotoCutout,
} from './types.ts';

/**
 * The red warning on every admin page while the photo cutout engine is on (photo studio phase
 * 2c): the site may be slower, with the cutouts of the last 24 hours against the cap. Read every
 * 60 s while the tab is visible; nothing shows while it is off or when the read fails. Its own
 * page shows the same state in its card, so the banner hides there.
 */
export function CutoutBanner() {
  const t = useTranslations('photo-cutout.banner');
  const [state, setState] = useState<PhotoCutout | null>(null);
  const read = useCallback(async () => {
    const answer = await callApi<unknown>('GET', PHOTO_CUTOUT_PATH);
    // A failed read keeps what was shown; the next poll tries again.
    if (answer.ok) setState(photoCutoutOf(answer.body));
  }, []);
  useEffect(() => {
    void read();
  }, [read]);
  usePoll(() => void read(), CUTOUT_BANNER_POLL_MS);
  const onItsPage = (usePathname() ?? '').replace(/\/+$/, '').endsWith(PHOTO_STUDIO_HREF);
  if (state === null || state.mode === 'off' || onItsPage) return null;
  return (
    <div className="mb-3 sm:mb-4">
      <Banner tone="critical" title={t('title')}>
        <p className="max-sm:sr-only">{t('body')}</p>
        <p className="mt-1 max-sm:mt-0">
          {t('runs', { runs: state.runsLast24h, cap: state.dailyCap })}{' '}
          <a className="font-semibold underline" href={PHOTO_STUDIO_HREF}>
            {t('link')}
          </a>
        </p>
      </Banner>
    </div>
  );
}
