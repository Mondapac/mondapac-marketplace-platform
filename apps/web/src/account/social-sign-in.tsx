'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from '../icons/icon.tsx';
import { readSignInProviders } from './customer-api.ts';

/** Google only (john, 3 Dec 2026). Apple, Facebook and passkeys are future items. */
export const SOCIAL_PROVIDERS = ['google'] as const;
export type SocialProvider = (typeof SOCIAL_PROVIDERS)[number];
/** How a provider round trip ended: signed in, refused or failed, or closed by the buyer. */
export type SocialResult = 'signed-in' | 'failed' | 'cancelled';

const isProvider = (value: string): value is SocialProvider =>
  (SOCIAL_PROVIDERS as readonly string[]).includes(value);

/** Sample: every provider signs in to the sample account after a short wait. */
export function sampleSocialSignIn(): Promise<SocialResult> {
  return new Promise((resolve) => setTimeout(() => resolve('signed-in'), 600));
}

/** Where the buyer goes back to after the provider's page (this site's own path only). */
const RETURN_KEY = 'mp.social-return';
/** A path of this site only: one slash first, never `//` or `/\` (those leave the site). */
const LOCAL_PATH = /^\/(?![/\\])/;
/** A kept return path is used within the provider's flow cookie's 10 minutes, never later. */
const RETURN_MAX_AGE_MS = 10 * 60 * 1000;

/** The page the provider start was pressed on, kept for the way back (not an account page). */
function keepReturnPath(): void {
  try {
    const path = `${window.location.pathname}${window.location.search}`;
    if (!LOCAL_PATH.test(path) || path.startsWith('/account')) {
      window.sessionStorage.removeItem(RETURN_KEY);
      return;
    }
    window.sessionStorage.setItem(RETURN_KEY, JSON.stringify({ path, at: Date.now() }));
  } catch {
    // Storage is blocked: the buyer lands on the account page.
  }
}

/** The page to go back to after a provider sign-in, once; null for the account page. */
export function takeReturnPath(): string | null {
  try {
    const raw = window.sessionStorage.getItem(RETURN_KEY);
    window.sessionStorage.removeItem(RETURN_KEY);
    const parsed: unknown = raw === null ? null : JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { path, at } = parsed as { path?: unknown; at?: unknown };
    if (typeof path !== 'string' || !LOCAL_PATH.test(path)) return null;
    if (typeof at !== 'number' || Date.now() - at > RETURN_MAX_AGE_MS) return null;
    return path;
  } catch {
    return null;
  }
}

/** The page navigation, behind a seam the tests replace (jsdom cannot leave the page). */
export const browser = {
  assign: (url: string): void => window.location.assign(url),
};

/**
 * Live: leaves for the provider's page through the API's start (a full navigation; the browser
 * comes back to /account?social=<outcome>). `link` connects the provider to the signed-in account.
 * The promise never settles: the page is leaving, so the button stays busy.
 */
export function startProviderSignIn(
  provider: SocialProvider,
  intent: 'sign-in' | 'link' = 'sign-in',
): Promise<SocialResult> {
  if (intent === 'sign-in') keepReturnPath();
  browser.assign(`/api/identity/customer/social/${provider}/start?intent=${intent}`);
  return new Promise(() => undefined);
}

let providersRead: Promise<readonly string[]> | null = null;

/** Forgets the providers read (tests). */
export function forgetSignInProviders(): void {
  providersRead = null;
}

/**
 * The providers to show. Live: the Market's configured ones, read once per page load (none until
 * the answer, so no button shows and then disappears); none at all without john's Google Cloud
 * client. Sample: Google.
 */
export function useSignInProviders(live: boolean): readonly SocialProvider[] {
  const [providers, setProviders] = useState<readonly SocialProvider[]>(
    live ? [] : SOCIAL_PROVIDERS,
  );
  useEffect(() => {
    if (!live) return;
    let current = true;
    providersRead ??= readSignInProviders();
    void providersRead.then((read) => {
      if (current) setProviders(read.filter(isProvider));
    });
    return () => {
      current = false;
    };
  }, [live]);
  return providers;
}

const legalLinks = {
  terms: (chunks: ReactNode) => <Link href="/terms">{chunks}</Link>,
  privacy: (chunks: ReactNode) => <Link href="/privacy">{chunks}</Link>,
};

/**
 * Continue with Google, beside the email forms of Log in and Create account. While the provider
 * opens the button waits; a failure says so and leaves the email form to use. `providers` empty
 * draws nothing. `separator`: the "or use your email" line under the button (the password form,
 * where Google sits above); the code step draws its own "or" above it.
 */
export function SocialSignIn({
  providers,
  start,
  onSignedIn,
  legal,
  separator = true,
}: {
  readonly providers: readonly SocialProvider[];
  readonly start: (provider: SocialProvider) => Promise<SocialResult>;
  readonly onSignedIn: () => void;
  /** The terms line for a new buyer; Create account has its own under the form. */
  readonly legal: boolean;
  readonly separator?: boolean;
}) {
  const t = useTranslations('account.auth');
  const [busy, setBusy] = useState<SocialProvider | null>(null);
  const [failed, setFailed] = useState<SocialProvider | null>(null);
  if (providers.length === 0) return null;
  const name = (provider: SocialProvider) => t(`providers.${provider}`);
  const press = (provider: SocialProvider) => {
    if (busy) return;
    setBusy(provider);
    setFailed(null);
    void start(provider)
      .catch((): SocialResult => 'failed')
      .then((result) => {
        setBusy(null);
        if (result === 'signed-in') onSignedIn();
        else if (result === 'failed') setFailed(provider);
      });
  };
  return (
    <div className="ac-social">
      {providers.map((provider) => (
        // aria-disabled, not disabled: the pressed button keeps focus while it waits.
        <button
          key={provider}
          className={`ac-sbtn ${provider}`}
          type="button"
          aria-disabled={busy ? true : undefined}
          aria-busy={busy === provider || undefined}
          onClick={() => press(provider)}
        >
          <GoogleMark />
          <span>
            {busy === provider
              ? t('connecting', { provider: name(provider) })
              : t('continue-with', { provider: name(provider) })}
          </span>
        </button>
      ))}
      <span className="sr-only" role="status">
        {busy ? t('connecting', { provider: name(busy) }) : ''}
      </span>
      {legal ? <p className="legal">{t.rich('social-agree', legalLinks)}</p> : null}
      {failed ? (
        <p className="ac-note ac-warn" role="alert">
          <Icon name="info" />
          <span>{t('social-failed', { provider: name(failed) })}</span>
        </p>
      ) : null}
      {separator ? (
        <p className="ac-or">
          <span>{t('or')}</span>
        </p>
      ) : null}
    </div>
  );
}

/** Google's four-colour G (its brand colours, required by Google's sign-in guidelines). */
function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.6 12.3c0-.8-.1-1.6-.2-2.3H12v4.3h5.9a5 5 0 01-2.2 3.3v2.8h3.6c2.1-1.9 3.3-4.8 3.3-8.1z"
      />
      <path
        fill="#34A853"
        d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.8c-1 .7-2.2 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.5H2.1v2.9A11 11 0 0012 23z"
      />
      <path fill="#FBBC05" d="M5.8 14.1a6.6 6.6 0 010-4.2V7H2.1a11 11 0 000 10z" />
      <path
        fill="#EA4335"
        d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.2-3.2A11 11 0 002.1 7l3.7 2.9C6.7 7.3 9.1 5.4 12 5.4z"
      />
    </svg>
  );
}
