'use client';

import { useEffect } from 'react';
import { PAGE_PREVIEW_PATH } from './frame-origins.ts';

/**
 * Takes the one-time token out of the address once the page is drawn (page editor PR 1.1; the blog
 * post preview passes its own `path`, blog upgrade PR 4.5; Hassan,
 * PR 2097 review better 2): the token is already spent, so the address bar, the tab's history and
 * anything that reads `location` later see only `/page-preview`. A reload then shows "This
 * preview has ended", as it would with the spent token.
 */
export function ForgetPreviewToken({ path = PAGE_PREVIEW_PATH }: { readonly path?: string } = {}) {
  useEffect(() => {
    if (window.location.search !== '') {
      window.history.replaceState(window.history.state, '', path);
    }
  }, [path]);
  return null;
}
