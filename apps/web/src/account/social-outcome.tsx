'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from '../icons/icon.tsx';
import { isSocialOutcome, type SocialOutcome } from '../storefront/social-outcomes.ts';
import { clearSignUpMarker, reportSignedUpAway } from '../popup/sign-up-marker.ts';
import { rememberBeenHere } from './been-here.ts';
import { clearFollowIntent, readFollowIntent } from './follow-button.tsx';
import { keepSocialNote } from './social-return.tsx';
import {
  isSocialProvider,
  startProviderSignIn,
  takeReturnPath,
  type SocialProvider,
} from './social-sign-in.tsx';

/**
 * A "Connect Google" (or Facebook) waiting for the buyer to prove the account is theirs: Google
 * named an email that already has an account (`link-required`), or Facebook, which gives us no
 * email, is new to us (`email-needed`). The buyer logs in or signs up with a code or password
 * first, then connects. Kept in this tab for 30 minutes, as `<provider>:<time>`.
 */
const LINK_KEY = 'mp.social-link';
const LINK_MAX_AGE_MS = 30 * 60 * 1000;

export function keepPendingLink(provider: SocialProvider): void {
  try {
    window.sessionStorage.setItem(LINK_KEY, `${provider}:${Date.now()}`);
  } catch {
    // Storage is blocked: the buyer can press the provider's button again after logging in.
  }
}

function pendingLink(): SocialProvider | null {
  try {
    const [provider = '', time] = (window.sessionStorage.getItem(LINK_KEY) ?? '').split(':');
    const at = Number(time);
    if (isSocialProvider(provider) && at > 0 && Date.now() - at < LINK_MAX_AGE_MS) return provider;
    window.sessionStorage.removeItem(LINK_KEY);
  } catch {
    // Nothing kept.
  }
  return null;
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
  'session-old',
  'already-linked',
  'account-disabled',
  'cancelled',
  'expired',
  'not-configured',
  'failed',
]);

/** Outcomes after which a waiting connect is over: done, or not possible by pressing again. */
const CONNECT_ENDED: ReadonlySet<SocialOutcome> = new Set([
  'linked',
  'already-linked',
  'email-mismatch',
  'session-old',
  'not-configured',
]);

/** Outcomes with words of their own when a connect ended with them (the buyer is signed in). */
const CONNECT_WORDS: ReadonlySet<SocialOutcome> = new Set([
  'cancelled',
  'expired',
  'failed',
  'not-configured',
]);

/** Log-ins that did not happen: a guest goes back to their page, which says so (./social-return.tsx). */
const BACK_AS_GUEST: ReadonlySet<SocialOutcome> = new Set([
  'cancelled',
  'expired',
  'failed',
  'not-configured',
]);

/** Outcomes that ask the buyer to log in first, then connect the provider. */
const CONNECT_AFTER: ReadonlySet<SocialOutcome> = new Set([
  'link-required',
  'email-needed',
  'sign-in-required',
]);

/**
 * The way back from a provider (/account?social=<outcome>&via=<provider>, set by the relay): reads the outcome once,
 * takes it out of the address (a reload does not repeat it), and shows what happened above the
 * log-in form or the account page. A sign-in goes back to the page the button was pressed on (or the
 * follow that waited), and one that did not happen goes back there too, with a line that says why.
 * `link-required` and
 * `email-needed` keep a "Connect" for after the buyer logs in.
 */
export function SocialOutcomeNotice({ signedIn }: { readonly signedIn: boolean }) {
  const t = useTranslations('account.auth');
  const router = useRouter();
  const [outcome, setOutcome] = useState<SocialOutcome | null>(null);
  const [provider, setProvider] = useState<SocialProvider>('google');
  const [linkWaiting, setLinkWaiting] = useState<SocialProvider | null>(null);
  const [connecting, setConnecting] = useState(false);

  // Read the outcome from the address once, then drop it from the address.
  useEffect(() => {
    const url = new URL(window.location.href);
    const value = url.searchParams.get('social');
    if (value === null) return;
    const via = url.searchParams.get('via') ?? '';
    const from = isSocialProvider(via) ? via : 'google';
    url.searchParams.delete('social');
    url.searchParams.delete('via');
    // Facebook adds #_=_ to the address it returns to; the browser carries it here.
    if (url.hash === '#_=_') url.hash = '';
    window.history.replaceState(
      window.history.state,
      '',
      `${url.pathname}${url.search}${url.hash}`,
    );
    if (!isSocialOutcome(value)) return;
    if (value === 'signed-up') reportSignedUpAway();
    if (!signedIn && BACK_AS_GUEST.has(value)) {
      const back = takeReturnPath();
      clearSignUpMarker();
      if (back !== null) {
        // As with a closed log-in dialog, a follow that waited for the log-in is over.
        clearFollowIntent();
        keepSocialNote(from, value);
        router.replace(back);
        return;
      }
    }
    if (CONNECT_AFTER.has(value)) keepPendingLink(from);
    if (CONNECT_ENDED.has(value)) clearPendingLink();
    setProvider(from);
    setOutcome(value);
    // Once, with what is known when the buyer lands here.
  }, []);

  // Signed in by the provider: back to where the buyer was.
  useEffect(() => {
    if (!signedIn || (outcome !== 'signed-in' && outcome !== 'signed-up')) return;
    rememberBeenHere();
    const back = readFollowIntent()?.path ?? takeReturnPath();
    if (back !== null) router.replace(back);
  }, [signedIn, outcome, router]);

  useEffect(() => {
    setLinkWaiting(signedIn ? pendingLink() : null);
  }, [signedIn, outcome]);

  const notes: ReactNode[] = [];
  if (outcome !== null) {
    const key = signedIn ? signedInMessage(outcome) : signedOutMessage(outcome);
    const next = outcome === 'link-required' || outcome === 'email-needed';
    if (key !== null)
      notes.push(
        <p
          key="outcome"
          className={REFUSALS.has(outcome) ? 'ac-note ac-warn' : 'ac-note'}
          role={REFUSALS.has(outcome) || next ? 'alert' : 'status'}
        >
          <Icon name={REFUSALS.has(outcome) || next ? 'info' : 'check'} />
          <span>{t(`${provider}.${key}`)}</span>
        </p>,
      );
  }
  if (linkWaiting !== null)
    notes.push(
      <div
        key="link"
        className="ac-note"
        role="region"
        aria-label={t(`${linkWaiting}.connect-title`)}
      >
        <Icon name="info" />
        <div className="ac-connect">
          <span>{t(`${linkWaiting}.connect-body`)}</span>
          <div className="ac-connect-acts">
            <button
              className="btn"
              type="button"
              aria-disabled={connecting || undefined}
              onClick={() => {
                if (connecting) return;
                setConnecting(true);
                // Waits afresh until it is connected: a cancelled try offers it again.
                keepPendingLink(linkWaiting);
                void startProviderSignIn(linkWaiting, 'link');
              }}
            >
              {t(`${linkWaiting}.${connecting ? 'connecting' : 'connect'}`)}
            </button>
            <button
              className="btn ghost"
              type="button"
              onClick={() => {
                clearPendingLink();
                setLinkWaiting(null);
              }}
            >
              {t(`${linkWaiting}.not-now`)}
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
  if (outcome === 'signed-in' || CONNECT_AFTER.has(outcome)) return null;
  return CONNECT_WORDS.has(outcome) ? `connect-${outcome}` : outcome;
}
