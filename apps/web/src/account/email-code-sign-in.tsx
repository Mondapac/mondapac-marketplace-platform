'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { EnglishOnlyLinks } from '../info/english-only.tsx';
import { Icon } from '../icons/icon.tsx';
import {
  giveMarketingConsent,
  signUpWithCode,
  startEmailCode,
  verifyEmailCode,
  type ApiResult,
  type EmailCodeSource,
} from './customer-api.ts';
import { CodeBoxes } from './code-boxes.tsx';
import { AcField } from './fields.tsx';
import { useLegalLinks } from './legal-links.tsx';
import {
  clearPendingCode,
  keepPendingCode,
  readPendingCode,
  type CodeForm,
} from './pending-code.ts';

type Step = 'email' | 'code' | 'welcome';

/** What the last call said, as the step words it. `locked` carries its wait in hours. */
type Problem =
  | { readonly kind: 'email-invalid' }
  | { readonly kind: 'throttled' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'invalid'; readonly attemptsLeft: number | null }
  | { readonly kind: 'format' }
  | { readonly kind: 'exhausted' }
  | { readonly kind: 'expired' }
  | { readonly kind: 'locked'; readonly hours: number }
  | { readonly kind: 'disabled' }
  | { readonly kind: 'name-invalid' };

/** Why the buyer is asked to log in, in place of the first step's general title. */
export interface SignInIntro {
  readonly title: string;
  /** The line under the title. */
  readonly note: ReactNode;
}

/** The digits of what was typed or pasted (spaces and dashes are allowed), at most six. */
export const digitsOf = (value: string): string => value.replace(/\D/gu, '').slice(0, 6);

/** Whole hours to show for a lock, rounded up, at least one. */
const hoursOf = (seconds: number | undefined): number =>
  Math.max(1, Math.ceil((seconds ?? 24 * 3600) / 3600));

/**
 * Sign in with an emailed one-time code (buyer sign-in redesign, phase 2). Three steps: email,
 * the six digits, and the Welcome step for an address without an account. The answer is the same
 * for every address, so nothing here tells whether an account exists until the code is right.
 * For the same reason a send that a limit refused looks like any other: the words never promise a
 * code, and the code step shows the other ways in (the password, and `children`).
 * `children` is what sits under the email form and the code form (the "or" line and Google, once
 * it is on). `source` says where on the site the form is, for the limits of the API.
 * `onUnavailable`: the Market has no code sign-in; the parent shows the password form with the
 * address the buyer typed, so the switch does not read as the same page asking again.
 * `inline`: the form is a part of a page that has its own title (checkout's Account step). The email
 * step then draws no title, a code this tab asked for that may still work opens the code step at
 * once, a new step is scrolled into view, and Terms and Privacy open in a new tab.
 */
export function EmailCodeSignIn({
  heading,
  onSignedIn,
  finishSignIn,
  onUsePassword,
  onResetPassword,
  onUnavailable,
  source,
  inline = false,
  intro,
  children,
}: {
  /** Draws a step's title; `back` is given on the code step (back to the email). */
  readonly heading: (title: string, back?: () => void) => ReactNode;
  readonly onSignedIn: () => void;
  /** Reads the session the API just opened and sets the signed-in customer. */
  readonly finishSignIn: () => Promise<'ok' | 'failed'>;
  /** Shows the password form, with the address typed so far. */
  readonly onUsePassword: (email: string) => void;
  /** Opens Forgot password with the address filled in: the way in while codes are locked. */
  readonly onResetPassword: (email: string) => void;
  readonly onUnavailable: (email: string) => void;
  readonly source?: EmailCodeSource;
  readonly inline?: boolean;
  /** Named on the email step; the later steps keep their own titles. */
  readonly intro?: SignInIntro;
  readonly children?: ReactNode;
}) {
  const t = useTranslations('account.auth.code');
  const tAuth = useTranslations('account.auth');
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const legalLinks = useLegalLinks(inline);
  const form: CodeForm = inline ? 'page' : 'other';
  const [pendingCode] = useState(() => (inline ? readPendingCode() : null));
  const [step, setStep] = useState<Step>(pendingCode === null ? 'email' : 'code');
  const [email, setEmail] = useState(pendingCode?.email ?? '');
  const [digits, setDigits] = useState('');
  const [firstName, setFirstName] = useState('');
  const [marketing, setMarketing] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);
  // Seconds until "Send it again" works, and what the last send said.
  const [wait, setWait] = useState(pendingCode?.resendIn ?? 0);
  const [resent, setResent] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [readyNote, setReadyNote] = useState(false);
  // The address the Welcome step creates the account for (the API's own answer).
  const [welcomeEmail, setWelcomeEmail] = useState('');

  // A new step puts the keyboard on its first field, whose description says what happened.
  // A layout effect moves focus in the same commit that shows the field: a passive effect
  // runs in a later scheduler task, so the field could be on screen (and read by a test or
  // typed into by a fast buyer) before focus arrived.
  const shown = useRef<Step | null>(null);
  useLayoutEffect(() => {
    if (shown.current === step) return;
    const first = shown.current === null;
    shown.current = step;
    if (first) return;
    const field = box.current?.querySelector<HTMLElement>('input');
    // In a page the shorter step may leave the field off screen; what is in view does not move.
    if (inline) field?.scrollIntoView?.({ block: 'nearest' });
    field?.focus({ preventScroll: true });
  }, [step, inline]);

  // Codes are locked: the code boxes are gone, so the message that says why takes the keyboard.
  const locked = step === 'code' && problem?.kind === 'locked';
  useLayoutEffect(() => {
    if (locked) box.current?.querySelector<HTMLElement>('[role="alert"]')?.focus();
  }, [locked]);

  // The resend countdown: a tick a second; the live region speaks only when it reaches zero.
  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => {
      setWait((left) => left - 1);
      if (wait === 1) setReadyNote(true);
    }, 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  /** Maps a refused call to what the step says. */
  function refuse(result: ApiResult<unknown>): Problem {
    if (result.kind === 'throttled')
      return result.code === 'code.locked'
        ? { kind: 'locked', hours: hoursOf(result.retryAfterSeconds) }
        : { kind: 'throttled' };
    if (result.kind === 'invalid') {
      if (result.code === 'validation.failed')
        return result.fields.some((field) => field.path === 'firstName')
          ? { kind: 'name-invalid' }
          : step === 'email'
            ? { kind: 'email-invalid' }
            : { kind: 'format' };
      if (result.code === 'code.invalid') {
        const left = result.details.attemptsLeft;
        return { kind: 'invalid', attemptsLeft: typeof left === 'number' ? left : null };
      }
      if (result.code === 'code.attempts-exhausted') return { kind: 'exhausted' };
      if (result.code === 'code.expired') return { kind: 'expired' };
      if (result.code === 'account.disabled') return { kind: 'disabled' };
    }
    return { kind: 'failed' };
  }

  /** Asks for a code (first time or "Send it again") and opens the code step. */
  function sendCode(to: string, again: boolean) {
    setProblem(null);
    if (again) setResent('sending');
    else setPending(true);
    void startEmailCode(to, source).then((result) => {
      setPending(false);
      if (result.kind === 'ok') {
        keepPendingCode(to, result.value, form);
        setEmail(to);
        setDigits('');
        setWait(result.value.resendAfterSeconds);
        setReadyNote(false);
        setResent(again ? 'sent' : 'idle');
        setStep('code');
        return;
      }
      setResent('idle');
      if (result.kind === 'invalid' && result.code === 'email-code.unavailable')
        return onUnavailable(to);
      // A refused "again" keeps the buyer on the code step with the message.
      const next = refuse(result);
      setProblem(next);
      if (next.kind === 'email-invalid') toEmail();
    });
  }

  /** The field says what is wrong; the keyboard goes back to it, so the reason is read out. */
  function toEmail() {
    box.current?.querySelector<HTMLElement>('input')?.focus();
  }

  function check(code: string) {
    if (pending) return;
    if (code.length !== 6) {
      setProblem({ kind: 'format' });
      return;
    }
    setProblem(null);
    setPending(true);
    void verifyEmailCode(code).then(async (result) => {
      if (result.kind === 'ok' && result.value.kind === 'welcome') {
        setPending(false);
        // The code did its work. A reload starts from the email: the API answers a request it has
        // verified with Welcome whatever is typed, so the code step must not come back for it.
        clearPendingCode(form);
        setWelcomeEmail(result.value.email);
        setStep('welcome');
        return;
      }
      if (result.kind === 'ok') {
        const done = await finishSignIn();
        setPending(false);
        if (done === 'ok') onSignedIn();
        else setProblem({ kind: 'failed' });
        return;
      }
      setPending(false);
      const next = refuse(result);
      setProblem(next);
      // No code of this request works any more: a reload starts from the email.
      if (['expired', 'exhausted', 'locked', 'disabled'].includes(next.kind))
        clearPendingCode(form);
      // A wrong code is retyped from the start.
      if (next.kind === 'invalid') {
        setDigits('');
        box.current?.querySelector<HTMLElement>('input')?.focus({ preventScroll: true });
      }
    });
  }

  function createAccount() {
    setProblem(null);
    setPending(true);
    void signUpWithCode(firstName.trim()).then(async (result) => {
      if (result.kind !== 'ok') {
        setPending(false);
        const next = refuse(result);
        if (next.kind === 'expired') {
          // The window closed: start again from the email, with the reason said there.
          clearPendingCode(form);
          setStep('email');
          setDigits('');
        }
        setProblem(next);
        return;
      }
      // Ticked only: consent is never given by default, and a failure here never undoes sign-in.
      const done = await finishSignIn();
      if (done === 'ok' && marketing) await giveMarketingConsent();
      setPending(false);
      if (done === 'ok') onSignedIn();
      else setProblem({ kind: 'failed' });
    });
  }

  /** Back from the code step to the email (Change email and the dialog's back arrow). */
  function changeEmail() {
    clearPendingCode(form);
    setProblem(null);
    setDigits('');
    setStep('email');
  }

  const note = (kind: Problem['kind'], values?: Record<string, number>): string =>
    t(`problem.${kind}`, values);
  const message =
    problem === null
      ? null
      : problem.kind === 'invalid' && problem.attemptsLeft !== null
        ? t('problem.invalid-left', { count: problem.attemptsLeft })
        : problem.kind === 'locked'
          ? note('locked', { hours: problem.hours })
          : note(problem.kind);
  const alert =
    message === null ? null : (
      <p className="ac-note ac-warn" role="alert" id={`${id}-problem`} tabIndex={-1}>
        <Icon name="info" />
        <span>{message}</span>
      </p>
    );

  if (step === 'welcome')
    return (
      <div ref={box} className="ac-dc">
        {heading(t('welcome.title'))}
        <form
          className="ac-f"
          onSubmit={(event) => {
            event.preventDefault();
            createAccount();
          }}
        >
          <p id={`${id}-welcome`}>{t('welcome.body', { email: welcomeEmail })}</p>
          <AcField
            label={t('welcome.first-name')}
            name="firstName"
            type="text"
            autoComplete="given-name"
            maxLength={60}
            value={firstName}
            onText={setFirstName}
            hint={t('welcome.first-name-hint')}
            error={problem?.kind === 'name-invalid' ? note('name-invalid') : undefined}
            aria-describedby={`${id}-welcome`}
          />
          <label className="ac-check">
            <input
              type="checkbox"
              checked={marketing}
              onChange={(event) => setMarketing(event.currentTarget.checked)}
            />
            <span>{t('welcome.marketing')}</span>
          </label>
          <p className="legal">
            {t.rich('welcome.agree', legalLinks)}
            <EnglishOnlyLinks />
          </p>
          {problem !== null && problem.kind !== 'name-invalid' ? alert : null}
          <button className="btn" type="submit" disabled={pending}>
            {pending ? t('welcome.creating') : t('welcome.submit')}
          </button>
        </form>
      </div>
    );

  // No code of this address works now: only the ways in that do are left.
  if (locked)
    return (
      <div ref={box} className="ac-dc">
        {heading(t('locked-title'), changeEmail)}
        <div className="ac-f">
          {alert}
          <button className="btn" type="button" onClick={() => onUsePassword(email)}>
            {t('use-password')}
          </button>
          <p id={`${id}-reset`}>{t('reset-hint')}</p>
          <button
            className="btn ghost"
            type="button"
            aria-describedby={`${id}-reset`}
            onClick={() => onResetPassword(email)}
          >
            {t('reset-password')}
          </button>
          <button className="lnk" type="button" onClick={changeEmail}>
            {t('change-email')}
          </button>
          {children}
        </div>
      </div>
    );

  if (step === 'code')
    return (
      <div ref={box} className="ac-dc">
        {heading(t('title'), changeEmail)}
        <form
          className="ac-f"
          onSubmit={(event) => {
            event.preventDefault();
            check(digits);
          }}
        >
          <p id={`${id}-sent`}>{t('sent', { email })}</p>
          <button className="lnk" type="button" onClick={changeEmail}>
            {t('change-email')}
          </button>
          <div className={problem !== null ? 'ac-fld ac-code bad' : 'ac-fld ac-code'}>
            <CodeBoxes
              groupId={`${id}-code`}
              value={digits}
              label={t('code-label')}
              digitLabel={(position, total) => t('code-digit', { position, total })}
              invalid={problem !== null}
              describedBy={problem !== null ? `${id}-sent ${id}-problem` : `${id}-sent`}
              onChange={(next) => {
                setDigits(next);
                if (problem !== null) setProblem(null);
                // The sixth digit sends the code; Continue stays for anyone who prefers it.
                if (next.length === 6) check(next);
              }}
            />
            {alert}
          </div>
          <button className="btn" type="submit" disabled={pending}>
            {pending ? t('checking') : t('continue')}
          </button>
          <div className="ac-resend">
            <button
              className="btn ghost"
              type="button"
              disabled={wait > 0 || resent === 'sending'}
              onClick={() => sendCode(email, true)}
            >
              {resent === 'sending'
                ? t('sending')
                : wait > 0
                  ? t('resend-in', { seconds: wait })
                  : t('resend')}
            </button>
            <div role="status" aria-live="polite" className="ac-live">
              {resent === 'sent' && wait > 0 ? (
                <p className="ac-note">
                  <Icon name="info" />
                  <span>{t('resent-maybe')}</span>
                </p>
              ) : readyNote && wait === 0 ? (
                <p>{t('resend-ready')}</p>
              ) : null}
            </div>
          </div>
          <p>{t('no-email')}</p>
          <button className="lnk" type="button" onClick={() => onUsePassword(email)}>
            {t('use-password')}
          </button>
          {children}
        </form>
      </div>
    );

  return (
    <div ref={box} className="ac-dc">
      {inline ? null : heading(intro?.title ?? t('start-title'))}
      {intro?.note}
      <form
        className="ac-f"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const to = email.trim();
          if (to === '') {
            setProblem({ kind: 'email-invalid' });
            toEmail();
            return;
          }
          sendCode(to, false);
        }}
      >
        <AcField
          label={t('email')}
          name="email"
          type="email"
          dir="ltr"
          autoComplete="email"
          inputMode="email"
          required
          value={email}
          onText={(text) => {
            if (problem?.kind === 'email-invalid') setProblem(null);
            setEmail(text);
          }}
          error={problem?.kind === 'email-invalid' ? note('email-invalid') : undefined}
        />
        {problem !== null && problem.kind !== 'email-invalid' ? alert : null}
        <p className="legal">
          {t.rich('start-note', legalLinks)}
          <EnglishOnlyLinks />
        </p>
        <button className="btn" type="submit" disabled={pending}>
          {pending ? t('sending') : t('continue')}
        </button>
        {children}
        <button className="lnk" type="button" onClick={() => onUsePassword(email)}>
          {t('use-password')}
        </button>
        <div className="ac-note">
          <Icon name="info" />
          <span>{tAuth('cart-kept')}</span>
        </div>
      </form>
    </div>
  );
}
