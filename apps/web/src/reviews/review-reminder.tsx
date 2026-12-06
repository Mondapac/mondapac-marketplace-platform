'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useStore } from '../shell/store-context.tsx';
import { readToReview } from './reviews-api.ts';
import { pendingOrdersOf } from './reviews-model.ts';

/** Kept for the browser tab's session: the reminder was shown (or closed) in this session. */
export const REMINDER_KEY = 'mondapac.review-reminder';

/** Pages where the reminder would be in the way, or says what the page says. */
const QUIET = [/^\/account\/reviews(?:\/|$)/u, /^\/checkout(?:\/|$)/u];

function alreadyShown(): boolean {
  try {
    return window.sessionStorage.getItem(REMINDER_KEY) !== null;
  } catch {
    // No storage (private mode): never nag on every page; show nothing.
    return true;
  }
}

function markShown(): void {
  try {
    window.sessionStorage.setItem(REMINDER_KEY, '1');
  } catch {
    // Nothing to keep it in; alreadyShown() already answers true then.
  }
}

/**
 * "N orders are waiting for your review" over the page (reviews v2 phase 5b), for a signed-in
 * buyer of a live storefront, at most once in a browser session: it is read on the first page
 * that may show it and marked as shown at once, so the next page load does not show it again.
 * The buyer can close it. Every buyer with a delivered order waiting is told the same way; nothing
 * while reviews are off for them, or the read fails.
 */
export function ReviewReminder() {
  const t = useTranslations('reviews.reminder');
  const { live, customer, sessionReady } = useStore();
  const path = usePathname() ?? '';
  const [count, setCount] = useState(0);
  const [closed, setClosed] = useState(false);
  const signedIn = live && sessionReady && customer !== null;
  const quiet = QUIET.some((pattern) => pattern.test(path));

  useEffect(() => {
    if (!signedIn || quiet || alreadyShown()) return;
    let current = true;
    void readToReview().then((result) => {
      if (!current || result.kind !== 'ok') return;
      const waiting = pendingOrdersOf(result.value).length;
      if (waiting === 0) return;
      markShown();
      setCount(waiting);
    });
    return () => {
      current = false;
    };
    // `quiet` is in the list: leaving the reviews page may show it, once.
  }, [signedIn, quiet]);

  if (!signedIn || quiet || closed || count === 0) return null;
  return (
    <div className="rv-reminder" role="status">
      <span className="rv-reminder-star" aria-hidden="true">
        ★
      </span>
      <p>{t('text', { count })}</p>
      <Link className="btn" href="/account/reviews" onClick={() => setClosed(true)}>
        {t('open')}
      </Link>
      <button
        className="btn ghost rv-reminder-close"
        type="button"
        aria-label={t('close')}
        onClick={() => setClosed(true)}
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>
  );
}
