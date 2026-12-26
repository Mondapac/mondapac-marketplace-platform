'use client';

import { useTranslations } from 'next-intl';
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { EnglishOnlyLinks } from '../info/english-only.tsx';
import { Icon } from '../icons/icon.tsx';
import { InviteSignUpLine } from '../invite/invite-ui.tsx';
import type { SignInOutcome } from '../shell/store-context.tsx';
import { EMAIL_CODE_SIGN_IN_SHOWN, SOCIAL_SIGN_IN_SHOWN } from '../storefront/features.ts';
import {
  requestPasswordReset,
  resendVerification,
  signUp,
  type EmailCodeSource,
} from './customer-api.ts';
import { EmailCodeSignIn, type SignInIntro } from './email-code-sign-in.tsx';
import { AcField, PasswordField } from './fields.tsx';
import { useLegalLinks } from './legal-links.tsx';
import { usePasswordRules } from './password-rules.ts';
import { keepSignUpPath } from './return-path.ts';
import {
  SocialSignIn,
  sampleSocialSignIn,
  startProviderSignIn,
  useSignInProviders,
  type SocialProvider,
  type SocialResult,
} from './social-sign-in.tsx';

const typed = (value: FormDataEntryValue | null): string =>
  typeof value === 'string' ? value : '';

/** `check`: "Check your email" after Create account, or after a log-in with an unconfirmed email. */
type Mode = 'code' | 'login' | 'new' | 'forgot' | 'sent' | 'check';

/** Why Create account was refused, as the form words it. */
type SignUpProblem = 'throttled' | 'failed';

/** Why "Send reset link" did not send: the throttle, a refused address, or any other failure. */
type ResetProblem = 'throttled' | 'email-invalid' | 'failed';

/** How the last "Send it again" ended. */
type Resend = 'idle' | 'pending' | 'sent' | 'throttled' | 'failed';

/**
 * Log in, Create account and the forgot-password flow, shared by the log-in dialog and the log-in
 * page. `heading` draws the title (an h2 with a close button in the dialog, the page's h1).
 * Sample: any submit signs in to the sample account; the reset answer never says whether the email
 * has an account. Live (`signIn` given): Log in calls it and shows what went wrong; Create account
 * sends the email and password (`ux.md` A2, customer variant: no name) and shows "Check your
 * email" (A3) whatever the address, with "Send it again"; the mailed link opens
 * /account/confirm-email (A4), which sends the buyer back to the page this form was on. Forgot password asks the API for a reset link (F3 step 1) and says
 * "sent" only once the API answered, in words that never tell whether the address has an account;
 * the mailed link opens /account/reset-password. The password rule shown is the request Market's,
 * read from the API.
 * A log-in with an unconfirmed email also leads to A3. Continue with Google shows with
 * SOCIAL_SIGN_IN_SHOWN; live, only once the Market's providers read names Google (it needs
 * john's Google Cloud client), and it leaves for Google's page (the way back is /account).
 */
export function AuthForms({
  heading,
  onSignedIn,
  social = SOCIAL_SIGN_IN_SHOWN,
  startSocial,
  signIn,
  finishCodeSignIn,
  emailCode = EMAIL_CODE_SIGN_IN_SHOWN,
  startMode = 'login',
  startWith,
  codeSource,
  inline = false,
  intro,
}: {
  /** `new` opens on Create account (an invite link's button does). */
  readonly startMode?: 'login' | 'new';
  /** Opens on that step with an address that is known already; `code` is the password form where no codes are. */
  readonly startWith?: { readonly mode: 'code' | 'login' | 'forgot'; readonly email: string };
  /**
   * Draws a step's title. `back` is given on a step that has one before it (the log-in dialog
   * draws it as an arrow beside the title; the log-in page leaves it out, its links do the same).
   */
  readonly heading: (title: string, back?: () => void) => ReactNode;
  readonly onSignedIn: () => void;
  readonly social?: boolean;
  readonly startSocial?: (provider: SocialProvider) => Promise<SocialResult>;
  /** Live sign-in; absent in sample mode. */
  readonly signIn?: (email: string, password: string) => Promise<SignInOutcome>;
  /** Live: reads the session a code sign-in opened. With `signIn`, the code steps lead the log-in. */
  readonly finishCodeSignIn?: () => Promise<'ok' | 'failed'>;
  /** The emailed-code sign-in is the first way in (live only; the password form stays one link away). */
  readonly emailCode?: boolean;
  /** Where on the site this form is, sent with a code or a new account; absent counts as `other`. */
  readonly codeSource?: EmailCodeSource;
  /** The form is a part of a page with its own title (checkout): see `EmailCodeSignIn`. */
  readonly inline?: boolean;
  /** Why the buyer is asked to log in: the first step's title and the line under it. */
  readonly intro?: SignInIntro;
}) {
  const t = useTranslations('account.auth');
  const legalLinks = useLegalLinks(inline);
  const codeFirst = emailCode && signIn !== undefined && finishCodeSignIn !== undefined;
  // An invite link's Create account button keeps the password form until invites use the code.
  const [mode, setMode] = useState<Mode>(
    startWith !== undefined && (codeFirst || startWith.mode !== 'code')
      ? startWith.mode
      : startMode === 'new' || !codeFirst
        ? startMode
        : 'code',
  );
  // Live: a refused sign-in or sign-up, and a call in flight.
  const [problem, setProblem] = useState<SignInOutcome | null>(null);
  const [signUpProblem, setSignUpProblem] = useState<SignUpProblem | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [pending, setPending] = useState(false);
  // The address "Check your email" names and "Send it again" uses.
  const [checkEmail, setCheckEmail] = useState('');
  const [resend, setResend] = useState<Resend>('idle');
  const [resetProblem, setResetProblem] = useState<ResetProblem | null>(null);
  // The address Forgot password was asked for: "Send it again" on the sent step uses it.
  const [resetEmail, setResetEmail] = useState('');
  const [forgotEmail, setForgotEmail] = useState(startWith?.email ?? '');
  // The address typed on the code steps: the password form opens with it filled in.
  const [typedEmail, setTypedEmail] = useState(startWith?.email ?? '');
  const live = signIn !== undefined;
  const rules = usePasswordRules(live);
  const providers = useSignInProviders(live && social);
  const start =
    startSocial ??
    (live
      ? (provider: SocialProvider) => startProviderSignIn(provider, 'sign-in', codeSource)
      : sampleSocialSignIn);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const last = useRef<Mode>(mode);
  // A new step keeps the keyboard in place: focus goes to its first field, or on a "sent" or
  // "check your email" step to its message, so a screen reader reads what happened. The Log in and
  // Create account switch keeps focus on the switch.
  useLayoutEffect(() => {
    const from = last.current;
    last.current = mode;
    const tabs = (m: Mode) => m === 'login' || m === 'new';
    if (from === mode || (tabs(from) && tabs(mode))) return;
    const target = box.current?.querySelector<HTMLElement>(
      mode === 'sent' || mode === 'check'
        ? ".ac-note[tabindex='-1']"
        : // The address came along from the code steps: the password is what is left to type.
          mode === 'login' && typedEmail !== ''
          ? 'input[name=password]'
          : 'input',
    );
    // In a page the shorter step may leave it off screen; what is in view does not move.
    if (inline) target?.scrollIntoView?.({ block: 'nearest' });
    target?.focus({ preventScroll: true });
  }, [mode, inline, typedEmail]);

  return (
    <div className="ac-dc" ref={box}>
      {body()}
    </div>
  );

  function clearProblems() {
    setProblem(null);
    setResetProblem(null);
    setSignUpProblem(null);
    setFieldErrors({});
  }

  function toCheck(email: string) {
    // The mailed link opens its own page; confirming there brings the buyer back to this one.
    keepSignUpPath();
    setCheckEmail(email);
    setResend('idle');
    clearProblems();
    setMode('check');
  }

  /** The words for a refused sign-up field; the value is never echoed. */
  function refusedFields(
    code: string,
    details: Readonly<Record<string, unknown>>,
    fields: readonly { path: string }[],
  ) {
    if (code === 'password.rejected') {
      const rule = details.rule;
      if (rule === 'common') return { password: t('sign-up.password-common') };
      if (rule === 'contains-identity') return { password: t('sign-up.password-identity') };
      return {
        password: rules
          ? t('sign-up.password-length', { min: rules.minLength, max: rules.maxLength })
          : t('sign-up.password-length-unknown'),
      };
    }
    if (code === 'validation.failed') {
      const paths = fields.map((field) => field.path);
      return {
        ...(paths.includes('email') ? { email: t('sign-up.email-invalid') } : {}),
        ...(paths.includes('password')
          ? {
              password: rules
                ? t('sign-up.password-length', { min: rules.minLength, max: rules.maxLength })
                : t('sign-up.password-length-unknown'),
            }
          : {}),
      };
    }
    return null;
  }

  function createAccount(email: string, password: string) {
    clearProblems();
    setPending(true);
    void signUp(email, password, codeSource).then((result) => {
      setPending(false);
      if (result.kind === 'ok') return toCheck(email);
      if (result.kind === 'throttled') return setSignUpProblem('throttled');
      if (result.kind === 'invalid') {
        const fields = refusedFields(result.code, result.details, result.fields);
        if (fields && Object.keys(fields).length > 0) return setFieldErrors(fields);
      }
      setSignUpProblem('failed');
    });
  }

  /** Forgot password: "sent" only after the API answered (the answer is the same for every address). */
  function sendResetLink(email: string) {
    clearProblems();
    const sent = () => {
      setResetEmail(email);
      setResend('idle');
      setMode('sent');
    };
    if (!live) return sent();
    setPending(true);
    void requestPasswordReset(email).then((result) => {
      setPending(false);
      if (result.kind === 'ok') return sent();
      if (result.kind === 'throttled') return setResetProblem('throttled');
      if (result.kind === 'invalid' && result.code === 'validation.failed') {
        setResetProblem('email-invalid');
        // The field says what is wrong; the keyboard goes back to it.
        box.current?.querySelector<HTMLElement>('input[name=email]')?.focus();
        return;
      }
      setResetProblem('failed');
    });
  }

  /** "Send it again" on the sent step: a new link for the same address, the same answer. */
  function sendResetAgain() {
    if (!live) return setResend('sent');
    setResend('pending');
    void requestPasswordReset(resetEmail).then((result) => {
      setResend(
        result.kind === 'ok' ? 'sent' : result.kind === 'throttled' ? 'throttled' : 'failed',
      );
    });
  }

  function sendAgain() {
    setResend('pending');
    void resendVerification(checkEmail).then((result) => {
      setResend(
        result.kind === 'ok' ? 'sent' : result.kind === 'throttled' ? 'throttled' : 'failed',
      );
    });
  }

  function body() {
    if (mode === 'code' && finishCodeSignIn !== undefined)
      return (
        <EmailCodeSignIn
          heading={heading}
          onSignedIn={onSignedIn}
          finishSignIn={finishCodeSignIn}
          {...(codeSource === undefined ? {} : { source: codeSource })}
          inline={inline}
          {...(intro === undefined ? {} : { intro })}
          startEmail={typedEmail}
          onUsePassword={(email) => {
            clearProblems();
            setTypedEmail(email.trim());
            setMode('login');
          }}
          onResetPassword={(email) => {
            clearProblems();
            setForgotEmail(email);
            setMode('forgot');
          }}
          onUnavailable={(email) => {
            setTypedEmail(email);
            setMode('login');
          }}
        >
          {social && providers.length > 0 ? (
            <>
              <p className="ac-or">
                <span>{t('code.or')}</span>
              </p>
              <SocialSignIn
                providers={providers}
                start={start}
                onSignedIn={onSignedIn}
                legal={false}
                separator={false}
              />
            </>
          ) : null}
        </EmailCodeSignIn>
      );
    if (mode === 'check')
      return (
        <>
          {heading(t('check.title'), () => setMode('login'))}
          <div className="ac-note" role="status" tabIndex={-1}>
            <Icon name="check" />
            <span>{t('check.body', { email: checkEmail })}</span>
          </div>
          <p>{t('check.spam')}</p>
          <div className="ac-live" role="status">
            {resend === 'sent' ? (
              <p className="ac-note">
                <Icon name="check" />
                <span>{t('check.sent-again')}</span>
              </p>
            ) : null}
          </div>
          {resend === 'throttled' || resend === 'failed' ? (
            <p className="ac-note ac-warn" role="alert">
              <Icon name="info" />
              <span>{t(`check.resend-${resend}`)}</span>
            </p>
          ) : null}
          <div>
            <button
              className="btn ghost"
              type="button"
              disabled={resend === 'pending' || checkEmail === ''}
              onClick={sendAgain}
            >
              {t('check.send-again')}
            </button>
          </div>
          <button className="lnk" type="button" onClick={() => setMode('login')}>
            {t('back-to-log-in')}
          </button>
        </>
      );
    if (mode === 'forgot' || mode === 'sent')
      return (
        <>
          {heading(t('reset-title'), () => {
            clearProblems();
            setMode('login');
          })}
          {mode === 'sent' ? (
            <>
              <div className="ac-note" role="status" tabIndex={-1}>
                <Icon name="info" />
                <span>{t('reset-sent')}</span>
              </div>
              <p>{t('reset-spam')}</p>
              <div className="ac-live" role="status">
                {resend === 'sent' ? (
                  <p className="ac-note">
                    <Icon name="info" />
                    <span>{t('reset-sent-again')}</span>
                  </p>
                ) : null}
              </div>
              {resend === 'throttled' || resend === 'failed' ? (
                <p className="ac-note ac-warn" role="alert">
                  <Icon name="info" />
                  <span>{t(`reset-${resend}`)}</span>
                </p>
              ) : null}
              <div>
                <button
                  className="btn ghost"
                  type="button"
                  disabled={resend === 'pending' || resetEmail === ''}
                  onClick={sendResetAgain}
                >
                  {resend === 'pending' ? t('sending-link') : t('check.send-again')}
                </button>
              </div>
              <button className="lnk" type="button" onClick={() => setMode('login')}>
                {t('back-to-log-in')}
              </button>
            </>
          ) : (
            <form
              method="post"
              className="ac-f"
              onSubmit={(event) => {
                event.preventDefault();
                sendResetLink(forgotEmail.trim());
              }}
            >
              <p>{t('reset-intro')}</p>
              <AcField
                label={t('email')}
                name="email"
                type="email"
                dir="ltr"
                autoComplete="email"
                required
                value={forgotEmail}
                onText={(text) => {
                  if (resetProblem === 'email-invalid') setResetProblem(null);
                  setForgotEmail(text);
                }}
                error={resetProblem === 'email-invalid' ? t('sign-up.email-invalid') : undefined}
              />
              {resetProblem === 'throttled' || resetProblem === 'failed' ? (
                <p className="ac-note ac-warn" role="alert">
                  <Icon name="info" />
                  <span>{t(`reset-${resetProblem}`)}</span>
                </p>
              ) : null}
              <div>
                <button className="btn" type="submit" disabled={pending}>
                  {pending ? t('sending-link') : t('send-link')}
                </button>
              </div>
              <button
                className="lnk"
                type="button"
                onClick={() => {
                  clearProblems();
                  setMode('login');
                }}
              >
                {t('back-to-log-in')}
              </button>
            </form>
          )}
        </>
      );

    const login = mode === 'login';
    // Without the code steps this form is the first step, so it is the one that says why.
    const why = codeFirst ? undefined : intro;
    return (
      <>
        {heading(
          why?.title ?? (login ? t('log-in') : t('create-title')),
          codeFirst
            ? () => {
                clearProblems();
                setMode('code');
              }
            : undefined,
        )}
        {why?.note}
        <div className="ac-tabs" role="group" aria-label={t('tabs')}>
          <button
            type="button"
            aria-pressed={login}
            aria-controls={`${id}-form`}
            onClick={() => {
              setMode('login');
              clearProblems();
            }}
          >
            {t('log-in')}
          </button>
          <button
            type="button"
            aria-pressed={!login}
            aria-controls={`${id}-form`}
            onClick={() => {
              setMode('new');
              clearProblems();
            }}
          >
            {t('create-account')}
          </button>
        </div>
        {social ? (
          <SocialSignIn
            providers={providers}
            start={start}
            onSignedIn={onSignedIn}
            legal={login}
            legalNewTab={inline}
          />
        ) : null}
        <form
          method="post"
          className="ac-f"
          id={`${id}-form`}
          onSubmit={(event) => {
            event.preventDefault();
            if (!signIn) return onSignedIn();
            const data = new FormData(event.currentTarget);
            const email = typed(data.get('email')).trim();
            const password = typed(data.get('password'));
            if (!login) return createAccount(email, password);
            clearProblems();
            setPending(true);
            void signIn(email, password).then((outcome) => {
              setPending(false);
              if (outcome === 'ok') onSignedIn();
              // A3 with "Send it again": the address is confirmed before the first session.
              else if (outcome === 'unverified') toCheck(email);
              else setProblem(outcome);
            });
          }}
        >
          <AcField
            label={t('email')}
            name="email"
            type="email"
            dir="ltr"
            autoComplete="email"
            required
            value={typedEmail}
            onText={setTypedEmail}
            error={login ? undefined : fieldErrors.email}
          />
          <PasswordField
            label={t('password')}
            name="password"
            autoComplete={login ? 'current-password' : 'new-password'}
            hint={
              login || !rules
                ? undefined
                : t('password-hint', { min: rules.minLength, max: rules.maxLength })
            }
            error={login ? undefined : fieldErrors.password}
            // The browser checks the length too, counted in UTF-16 units: the API's count (code
            // points after NFKC) is the one that decides.
            minLength={login || !rules ? undefined : rules.minLength}
            required
          />
          {login ? (
            <>
              <button
                className="lnk"
                type="button"
                onClick={() => {
                  clearProblems();
                  setMode('forgot');
                }}
              >
                {t('forgot')}
              </button>
              {codeFirst ? (
                <button
                  className="lnk"
                  type="button"
                  onClick={() => {
                    clearProblems();
                    setMode('code');
                  }}
                >
                  {t('code.use-code')}
                </button>
              ) : null}
            </>
          ) : (
            <p className="legal">
              {t.rich('agree', legalLinks)}
              <EnglishOnlyLinks />
            </p>
          )}
          <div className="ac-note">
            <Icon name="info" />
            <span>{t('cart-kept')}</span>
          </div>
          {login ? null : <InviteSignUpLine />}
          {login && problem ? (
            <p className="ac-note ac-warn" role="alert">
              <Icon name="info" />
              <span>{t(`problem.${problem}`)}</span>
            </p>
          ) : null}
          {!login && signUpProblem ? (
            <p className="ac-note ac-warn" role="alert">
              <Icon name="info" />
              <span>{t(`sign-up.${signUpProblem}`)}</span>
            </p>
          ) : null}
          <button className="btn" type="submit" disabled={pending}>
            {login ? t('log-in') : pending ? t('sign-up.creating') : t('create-account')}
          </button>
        </form>
      </>
    );
  }
}
