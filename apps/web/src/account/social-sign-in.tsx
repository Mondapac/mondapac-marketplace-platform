'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { EnglishOnlyLinks } from '../info/english-only.tsx';
import { Icon } from '../icons/icon.tsx';
import { readSignInProviders, type EmailCodeSource } from './customer-api.ts';
import { useLegalLinks } from './legal-links.tsx';
import { keepPath, takePath } from './return-path.ts';
import { signUpOrigin } from './sign-up-origin.ts';

/** Google (john, 3 Dec 2026) and Facebook (25 Dec 2026). Apple and passkeys are future items. */
export const SOCIAL_PROVIDERS = ['google', 'facebook'] as const;
export type SocialProvider = (typeof SOCIAL_PROVIDERS)[number];
/** How a provider round trip ended: signed in, refused or failed, or closed by the buyer. */
export type SocialResult = 'signed-in' | 'failed' | 'cancelled';

export const isSocialProvider = (value: string): value is SocialProvider =>
  (SOCIAL_PROVIDERS as readonly string[]).includes(value);

/** Sample: Google alone, as the site opens with. */
const SAMPLE_PROVIDERS: readonly SocialProvider[] = ['google'];

/** Sample: every provider signs in to the sample account after a short wait. */
export function sampleSocialSignIn(): Promise<SocialResult> {
  return new Promise((resolve) => setTimeout(() => resolve('signed-in'), 600));
}

/** Where the buyer goes back to after the provider's page (this site's own path only). */
const RETURN_KEY = 'mp.social-return';
/** A kept return path is used within the provider's flow cookie's 10 minutes, never later. */
const RETURN_MAX_AGE_MS = 10 * 60 * 1000;

const returnStore = () => window.sessionStorage;

/** The page the provider start was pressed on, kept for the way back (not an account page). */
function keepReturnPath(): void {
  keepPath(returnStore, RETURN_KEY, (path) => !path.startsWith('/account'));
}

/** The page to go back to after a provider sign-in, once; null for the account page. */
export function takeReturnPath(): string | null {
  return takePath(returnStore, RETURN_KEY, RETURN_MAX_AGE_MS);
}

/** The page navigation, behind a seam the tests replace (jsdom cannot leave the page). */
export const browser = {
  assign: (url: string): void => window.location.assign(url),
  reload: (): void => window.location.reload(),
};

/**
 * Live: leaves for the provider's page through the API's start (a full navigation; the browser
 * comes back to /account?social=<outcome>). `link` connects the provider to the signed-in account.
 * `source` says where on the site the button is, for an account made this way (./sign-up-origin.ts).
 * The promise never settles: the page is leaving, so the button stays busy.
 */
export function startProviderSignIn(
  provider: SocialProvider,
  intent: 'sign-in' | 'link' = 'sign-in',
  source?: EmailCodeSource,
): Promise<SocialResult> {
  const query = new URLSearchParams({ intent });
  if (intent === 'sign-in') {
    keepReturnPath();
    const origin = signUpOrigin(source);
    if (origin !== undefined) {
      query.set('source', origin.source);
      query.set('arm', origin.arm);
    }
  }
  browser.assign(`/api/identity/customer/social/${provider}/start?${query}`);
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
 * client or Facebook app, or with the admin's switch off. Sample: Google.
 */
export function useSignInProviders(live: boolean): readonly SocialProvider[] {
  const [providers, setProviders] = useState<readonly SocialProvider[]>(
    live ? [] : SAMPLE_PROVIDERS,
  );
  useEffect(() => {
    if (!live) return;
    let current = true;
    providersRead ??= readSignInProviders();
    void providersRead.then((read) => {
      if (current) setProviders(read.filter(isSocialProvider));
    });
    return () => {
      current = false;
    };
  }, [live]);
  return providers;
}

/**
 * Continue with Google or Facebook, beside the email forms of Log in and Create account. While the provider
 * opens the button waits; a failure says so and leaves the email form to use. `providers` empty
 * draws nothing. `separator`: the "or use your email" line under the button (the password form,
 * where the providers sit above); the code step draws its own "or" above it.
 */
export function SocialSignIn({
  providers,
  start,
  onSignedIn,
  legal,
  legalNewTab = false,
  separator = true,
}: {
  readonly providers: readonly SocialProvider[];
  readonly start: (provider: SocialProvider) => Promise<SocialResult>;
  readonly onSignedIn: () => void;
  /** The terms line for a new buyer; Create account has its own under the form. */
  readonly legal: boolean;
  readonly legalNewTab?: boolean;
  readonly separator?: boolean;
}) {
  const t = useTranslations('account.auth');
  const legalLinks = useLegalLinks(legalNewTab);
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
          {MARKS[provider]}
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
      {legal ? (
        <p className="legal">
          {t.rich('social-agree', legalLinks)}
          <EnglishOnlyLinks />
        </p>
      ) : null}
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

/** Facebook's round f in its brand blue (its brand guidelines). */
function FacebookMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#1877F2"
        d="M24 12a12 12 0 10-13.9 11.9v-8.4h-3V12h3V9.4c0-3 1.8-4.7 4.6-4.7 1.3 0 2.7.2 2.7.2v3h-1.5c-1.5 0-2 .9-2 1.9V12h3.3l-.5 3.5h-2.8v8.4A12 12 0 0024 12z"
      />
    </svg>
  );
}

const MARKS: Readonly<Record<SocialProvider, ReactNode>> = {
  google: <GoogleMark />,
  facebook: <FacebookMark />,
};
