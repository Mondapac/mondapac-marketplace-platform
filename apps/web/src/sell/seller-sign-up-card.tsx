'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
} from 'react';
import { EnglishOnlyLinks } from '../info/english-only.tsx';
import { AcField } from '../account/fields.tsx';
import { Icon } from '../icons/icon.tsx';
import type { SellerSignUpAnswer, SellerSignUpField } from '../storefront/types.ts';
import { signUpSeller } from './actions.ts';
import { SellerSignUpClosed } from './seller-sign-up-closed.tsx';
import {
  SIGN_UP_FIELDS,
  checkSignUp,
  minutesOf,
  type SellerSignUpErrors,
  type SellerSignUpInput,
} from './sign-up-rules.ts';
import { SELL_FORM_ID } from './seller-area-check.tsx';

type Banner =
  { readonly kind: 'throttled'; readonly minutes: number } | { readonly kind: 'failed' };

const privacyLink = (chunks: ReactNode) => <Link href="/privacy">{chunks}</Link>;
const termsLinks = {
  terms: (chunks: ReactNode) => <Link href="/sell/terms">{chunks}</Link>,
  guidelines: (chunks: ReactNode) => <Link href="/sell/guidelines">{chunks}</Link>,
};

/**
 * The sell page's form card (identity `ux.md` A2): name and email only. Every accepted sign-up
 * goes to the seller panel's code page, where the emailed code and then the password are entered
 * (ADR-0071 decision 6), so this page never says whether an address already has an account. Too
 * many attempts disables the button for the wait the API gives.
 */
export function SellerSignUpCard({
  signInUrl,
  sellerTermsLive = false,
  submit = signUpSeller,
  leave = (next) => window.location.assign(next),
}: {
  readonly signInUrl: string;
  /**
   * Whether the Seller terms page is published. The "you agree to the Seller terms" line shows
   * only then: nobody is asked to accept terms they cannot read (they wait for the lawyer).
   */
  readonly sellerTermsLive?: boolean;
  readonly submit?: (input: SellerSignUpInput) => Promise<SellerSignUpAnswer>;
  /** Goes to the code page on the seller panel's host. */
  readonly leave?: (next: string) => void;
}) {
  const t = useTranslations('sell');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<SellerSignUpErrors>({});
  const [banner, setBanner] = useState<Banner | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [closed, setClosed] = useState(false);
  // On the way to the code page: the button stays busy, so a second press starts no second sign-up.
  const [leaving, setLeaving] = useState(false);
  const [pending, startTransition] = useTransition();
  const busy = pending || leaving;
  const card = useRef<HTMLDivElement>(null);
  // What to focus once the next render is on screen: the first bad field, or the closed title.
  const focusNext = useRef<string | null>(null);

  useLayoutEffect(() => {
    const selector = focusNext.current;
    if (selector === null) return;
    // The title may not be on screen yet in this commit; then the next one takes the focus.
    const target = card.current?.querySelector<HTMLElement>(selector);
    if (!target) return;
    focusNext.current = null;
    target.focus();
  });

  // The button stays off for the wait the API gave, then the banner goes.
  useEffect(() => {
    if (banner?.kind !== 'throttled') return;
    setBlocked(true);
    const timer = setTimeout(
      () => {
        setBlocked(false);
        setBanner(null);
      },
      banner.minutes * 60 * 1000,
    );
    return () => clearTimeout(timer);
  }, [banner]);

  // Back from the code page to a page the browser kept: the form works again.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) setLeaving(false);
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  const message = (field: SellerSignUpField): string | undefined => {
    const code = errors[field];
    if (code === undefined) return undefined;
    if (code === 'required') return t(`errors.${field}-required`);
    return t(`errors.${code}`);
  };

  const showErrors = (found: SellerSignUpErrors) => {
    setErrors(found);
    const first = SIGN_UP_FIELDS.find((field) => found[field] !== undefined);
    if (first !== undefined) focusNext.current = `[name="${first}"]`;
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || blocked) return;
    const input = { name, email };
    const found = checkSignUp(input);
    setBanner(null);
    if (Object.keys(found).length > 0) {
      showErrors(found);
      return;
    }
    setErrors({});
    startTransition(async () => {
      let answer: SellerSignUpAnswer;
      try {
        answer = await submit(input);
      } catch {
        answer = { kind: 'failed' };
      }
      switch (answer.kind) {
        case 'accepted':
          setLeaving(true);
          leave(answer.next);
          return;
        case 'invalid':
          showErrors(answer.fields);
          return;
        case 'throttled':
          setBanner({ kind: 'throttled', minutes: minutesOf(answer.retryAfterSeconds) });
          return;
        case 'closed':
          // Sign-up closed while the form was open: the closed message takes its place.
          setClosed(true);
          focusNext.current = '.sg-mail h2';
          return;
        default:
          setBanner({ kind: 'failed' });
      }
    });
  };

  if (closed)
    return (
      <div className="sg-card" id={SELL_FORM_ID} ref={card}>
        <SellerSignUpClosed signInUrl={signInUrl} />
      </div>
    );

  return (
    <div className="sg-card" id={SELL_FORM_ID} ref={card}>
      {/* `post`: sent before the page's script runs, the name and email must not land in the URL. */}
      <form
        method="post"
        className="sg-form"
        noValidate
        onSubmit={onSubmit}
        aria-labelledby="sg-form-title"
      >
        <h2 id="sg-form-title">{t('form.title')}</h2>
        <p className="sub">{t('form.sub')}</p>
        {banner === null ? null : (
          <div className={banner.kind === 'failed' ? 'sg-ban err' : 'sg-ban'} role="alert">
            <Icon name={banner.kind === 'failed' ? 'warn' : 'clock'} />
            <div>
              {banner.kind === 'failed'
                ? t('form.failed')
                : t('form.throttled', { minutes: banner.minutes })}
            </div>
          </div>
        )}
        <AcField
          label={t('form.name')}
          name="name"
          type="text"
          autoComplete="name"
          maxLength={200}
          value={name}
          onText={(value) => {
            setName(value);
            if (errors.name) setErrors({ ...errors, name: undefined });
          }}
          error={message('name')}
        />
        <AcField
          label={t('form.email')}
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={320}
          value={email}
          onText={(value) => {
            setEmail(value);
            if (errors.email) setErrors({ ...errors, email: undefined });
          }}
          hint={t('form.email-hint')}
          error={message('email')}
        />
        <p className="sg-note">
          {t.rich('form.privacy-notice', { privacy: privacyLink })}
          {/* Once, after the last sentence that links to a legal page. */}
          {sellerTermsLive ? null : <EnglishOnlyLinks />}
        </p>
        {sellerTermsLive ? (
          <p className="sg-note">
            {t.rich('form.terms-later', termsLinks)}
            <EnglishOnlyLinks />
          </p>
        ) : null}
        <button className="btn" type="submit" disabled={busy || blocked} aria-busy={busy}>
          {busy ? t('form.sending') : t('form.submit')}
        </button>
      </form>
      <hr className="sg-sep" />
      <p className="sg-note">
        {t.rich('form.have-account', { link: (chunks) => <a href={signInUrl}>{chunks}</a> })}
      </p>
      <p className="sg-note">{t('form.separate')}</p>
    </div>
  );
}
