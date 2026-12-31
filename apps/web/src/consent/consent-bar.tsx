'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { forgetPendingLink, pendingLink, takePendingLink } from '../campaign-link/campaign-link.ts';
import { isPagePreviewPath } from '../page-preview/frame-origins.ts';
import { isPopupPreviewPath } from '../popup/preview-path.ts';
import { mustAsk, type Consent } from './consent.ts';
import { CookieIcon } from './cookie-icon.tsx';
import { saveConsent } from './save-consent.ts';

/** What Accept agrees to depends on the Market; each text says all of it. */
const TEXTS = {
  'false-false': { long: 'body', short: 'short' },
  'true-false': { long: 'body-analytics', short: 'short-analytics' },
  'false-true': { long: 'body-campaigns', short: 'short-campaigns' },
  'true-true': { long: 'body-analytics-campaigns', short: 'short-analytics-campaigns' },
} as const;

/**
 * The first-visit cookie bar: Accept, Reject and Settings with equal weight. A labelled region
 * above the tab bar, not a dialog: it takes no focus, Escape does nothing, and the page stays
 * usable. Hidden on the cookie settings page, which asks the same question, and on the page
 * editor's preview, which an admin looks at inside the panel (no choice is saved, so nothing
 * optional runs there). On a phone (under
 * 700px) the CSS shows the compact form instead: a two-line summary with Cookie settings as an
 * inline link, and Accept and Reject side by side; the long text and the Settings button are
 * the tablet and desktop form. A buyer who chose before their Market counted campaign links is asked
 * once more, and so is one who chose before quick sign-in with Google was on. It also takes the link a buyer came by out of the address, on every page.
 */
export function ConsentBar({
  initial,
  analyticsAvailable = false,
  campaignsAvailable = false,
  googleAvailable = false,
}: {
  readonly initial: Consent | null;
  /** The Market has a measurement ID: Accept also turns analytics on, and the text says so. */
  readonly analyticsAvailable?: boolean;
  /** The Market counts the sales of campaign links: Accept agrees to it, and the text says so. */
  readonly campaignsAvailable?: boolean;
  /** Quick sign-in with Google is on: Accept agrees to it, and a sentence of its own says so. */
  readonly googleAvailable?: boolean;
}) {
  const t = useTranslations('consent');
  const pathname = usePathname();
  // The layout passes the saved choice again after a save on the settings page.
  const [decided, setDecided] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();
  useEffect(takePendingLink, [pathname]);
  if (
    decided ||
    !mustAsk(initial, campaignsAvailable, googleAvailable) ||
    pathname === '/cookies' ||
    isPagePreviewPath(pathname)
  ) {
    return null;
  }
  // The popup preview, like the page preview (popup upgrade PR 2.3).
  if (isPopupPreviewPath(pathname)) return null;

  const choose = (on: boolean) => {
    setFailed(false);
    startTransition(async () => {
      try {
        // Nothing is agreed to, or refused, that this bar did not name.
        await saveConsent(on, on, on, pendingLink(), googleAvailable ? on : null);
        forgetPendingLink();
        setDecided(true);
      } catch {
        setFailed(true);
      }
    });
  };

  const text = TEXTS[`${analyticsAvailable}-${campaignsAvailable}`];
  return (
    <section className="consent" aria-labelledby="consent-title">
      <div className="consent-lead">
        <CookieIcon />
        <div className="consent-text">
          <h2 id="consent-title">{t('title')}</h2>
          <p className="consent-long">
            {t(text.long)}
            {googleAvailable ? <> {t('google')}</> : null}
          </p>
          <p className="consent-short">
            {t.rich(text.short, {
              // The link stays last.
              settings: (chunks) => (
                <>
                  {googleAvailable ? <>{t('google-short')} </> : null}
                  <Link href="/cookies">{chunks}</Link>
                </>
              ),
            })}
          </p>
          {failed ? (
            <p className="consent-error" role="alert">
              {t('error')}
            </p>
          ) : null}
        </div>
      </div>
      <div className="consent-actions">
        <button className="btn" type="button" disabled={pending} onClick={() => choose(true)}>
          {t('accept')}
        </button>
        <button className="btn" type="button" disabled={pending} onClick={() => choose(false)}>
          {t('reject')}
        </button>
        <Link className="btn" href="/cookies">
          {t('settings')}
        </Link>
      </div>
    </section>
  );
}
