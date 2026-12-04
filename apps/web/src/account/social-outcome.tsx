'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from '../icons/icon.tsx';
import { isSocialOutcome, type SocialOutcome } from '../storefront/social-outcomes.ts';
import { readFollowIntent } from './follow-button.tsx';
import { startProviderSignIn, takeReturnPath } from './social-sign-in.tsx';

/**
 * A "Connect Google" waiting for the buyer to prove the account is theirs: Google named an email
 * that already has an account (`link-required`), so the buyer logs in with a code or password
 * first, then connects. Kept in this tab for 30 minutes.
 */
const LINK_KEY = 'mp.social-link';
const LINK_MAX_AGE_MS = 30 * 60 * 1000;

function keepPendingLink(): void {
  try {
    window.sessionStorage.setItem(LINK_KEY, String(Date.now()));
  } catch {
    // Storage is blocked: the buyer can press Continue with Google again after logging in.
  }
}

function pendingLink(): boolean {
  try {
    const at = Number(window.sessionStorage.getItem(LINK_KEY));
    if (Number.isFinite(at) && at > 0 && Date.now() - at < LINK_MAX_AGE_MS) return true;
    window.sessionStorage.removeItem(LINK_KEY);
  } catch {
    // Nothing kept.
  }
  return false;
}

function clearPendingLink(): void {
  try {
    window.sessionStorage.removeItem(LINK_KEY);
  } catch {
    // Nothing to clear.
  }
}

/** Outcomes that say something went wrong; the others are good news or the next step. */
const REFUSALS: ReadonlySet<SocialOutcome> = new Set([
  'sign-in-required',
  'email-unverified',
  'email-mismatch',
  'already-linked',
  'account-disabled',
  'cancelled',
  'expired',
  'not-configured',
  'failed',
]);

/**
 * The way back from Google (/account?social=<outcome>, set by the relay): reads the outcome once,
 * takes it out of the address (a reload does not repeat it), and shows what happened above the
 * log-in form or the account page. A sign-in goes back to the page Google was pressed on (or the
 * follow that waited). `link-required` keeps a "Connect Google" for after the buyer logs in.
 */
export function SocialOutcomeNotice({ signedIn }: { readonly signedIn: boolean }) {
  const t = useTranslations('account.auth.google');
  const router = useRouter();
  const [outcome, setOutcome] = useState<SocialOutcome | null>(null);
  const [linkWaiting, setLinkWaiting] = useState(false);
  const [connecting, setConnecting] = useState(false);

  // Read the outcome from the address once, then drop it from the address.
  useEffect(() => {
    const url = new URL(window.location.href);
    const value = url.searchParams.get('social');
    if (value === null) return;
    url.searchParams.delete('social');
    window.history.replaceState(
      window.history.state,
      '',
      `${url.pathname}${url.search}${url.hash}`,
    );
    if (!isSocialOutcome(value)) return;
    if (value === 'link-required' || value === 'sign-in-required') keepPendingLink();
    if (value === 'linked' || value === 'already-linked' || value === 'email-mismatch')
      clearPendingLink();
    setOutcome(value);
  }, []);

  // Signed in by Google: back to where the buyer was.
  useEffect(() => {
    if (!signedIn || (outcome !== 'signed-in' && outcome !== 'signed-up')) return;
    const back = readFollowIntent()?.path ?? takeReturnPath();
    if (back !== null) router.replace(back);
  }, [signedIn, outcome, router]);

  useEffect(() => {
    setLinkWaiting(signedIn && pendingLink());
  }, [signedIn, outcome]);

  const notes: ReactNode[] = [];
  if (outcome !== null) {
    const key = signedIn ? signedInMessage(outcome) : signedOutMessage(outcome);
    if (key !== null)
      notes.push(
        <p
          key="outcome"
          className={REFUSALS.has(outcome) ? 'ac-note ac-warn' : 'ac-note'}
          role={REFUSALS.has(outcome) || outcome === 'link-required' ? 'alert' : 'status'}
        >
          <Icon name={REFUSALS.has(outcome) || outcome === 'link-required' ? 'info' : 'check'} />
          <span>{t(key)}</span>
        </p>,
      );
  }
  if (linkWaiting)
    notes.push(
      <div key="link" className="ac-note" role="region" aria-label={t('connect-title')}>
        <Icon name="info" />
        <div className="ac-connect">
          <span>{t('connect-body')}</span>
          <div className="ac-connect-acts">
            <button
              className="btn"
              type="button"
              aria-disabled={connecting || undefined}
              onClick={() => {
                if (connecting) return;
                setConnecting(true);
                clearPendingLink();
                void startProviderSignIn('google', 'link');
              }}
            >
              {connecting ? t('connecting') : t('connect')}
            </button>
            <button
              className="btn ghost"
              type="button"
              onClick={() => {
                clearPendingLink();
                setLinkWaiting(false);
              }}
            >
              {t('not-now')}
            </button>
          </div>
        </div>
      </div>,
    );
  if (notes.length === 0) return null;
  const box = <div className="ac-social-out">{notes}</div>;
  // Signed in, it sits above the account page, in the page's own column.
  return signedIn ? <div className="ac ac-social-top">{box}</div> : box;
}

/** The message key for an outcome while signed out (above the log-in form), or none. */
function signedOutMessage(outcome: SocialOutcome): string | null {
  // A sign-in whose session could not be read: the buyer logs in again.
  if (outcome === 'signed-in' || outcome === 'signed-up' || outcome === 'linked') return 'failed';
  return outcome;
}

/** The message key for an outcome while signed in (above the account page), or none. */
function signedInMessage(outcome: SocialOutcome): string | null {
  if (outcome === 'signed-in' || outcome === 'link-required' || outcome === 'sign-in-required')
    return null;
  return outcome;
}
