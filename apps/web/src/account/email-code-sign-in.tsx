'use client';

import { useTranslations } from 'next-intl';
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { EnglishOnlyLinks } from '../info/english-only.tsx';
import { Icon } from '../icons/icon.tsx';
import type { EmailCodeSource } from './customer-api.ts';
import { reportSignedUpAway } from '../popup/sign-up-marker.ts';
import { CodeBoxes } from './code-boxes.tsx';
import { AcField } from './fields.tsx';
import { useLegalLinks } from './legal-links.tsx';
import { readPendingCode } from './pending-code.ts';
import { codeIsWrong, useEmailCode, type CodeProblem, type CodeStep } from './use-email-code.ts';

/** Why the buyer is asked to log in, in place of the first step's general title. */
export interface SignInIntro {
  readonly title: string;
  /** The line under the title. */
  readonly note: ReactNode;
}

/** The digits of what was typed or pasted (spaces and dashes are allowed), at most six. */
export const digitsOf = (value: string): string => value.replace(/\D/gu, '').slice(0, 6);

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
  startEmail,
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
  /** An address typed in another form of this window. */
  readonly startEmail?: string;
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
  const [pendingCode] = useState(() => (inline ? readPendingCode() : null));
  const {
    step,
    email,
    setEmail,
    digits,
    setDigits,
    problem,
    clearProblem,
    pending,
    wait,
    resent,
    readyNote,
    welcomeEmail,
    sendCode,
    check,
    createAccount,
    changeEmail,
  } = useEmailCode({
    form: inline ? 'page' : 'other',
    startWith: pendingCode,
    startEmail,
    source,
    finishSignIn,
    onSignedIn,
    onUnavailable,
    // A guest who went on here from the sign-up popup.
    onProgress: (done) => {
      if (done === 'created') reportSignedUpAway();
    },
  });
  const [firstName, setFirstName] = useState('');
  const [marketing, setMarketing] = useState(false);

  // A new step puts the keyboard on its first field, whose description says what happened.
  // A layout effect moves focus in the same commit that shows the field: a passive effect
  // runs in a later scheduler task, so the field could be on screen (and read by a test or
  // typed into by a fast buyer) before focus arrived.
  const shown = useRef<CodeStep | null>(null);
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

  // What the field says is wrong: the keyboard goes back to it, so the reason is read out.
  useLayoutEffect(() => {
    if (problem?.kind === 'email-invalid' || problem?.kind === 'invalid')
      box.current
        ?.querySelector<HTMLElement>('input')
        ?.focus({ preventScroll: problem.kind === 'invalid' });
  }, [problem]);

  const note = (kind: CodeProblem['kind'], values?: Record<string, number>): string =>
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
          method="post"
          className="ac-f"
          onSubmit={(event) => {
            event.preventDefault();
            createAccount(firstName, marketing);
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
          method="post"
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
          <div className={codeIsWrong(problem) ? 'ac-fld ac-code bad' : 'ac-fld ac-code'}>
            <CodeBoxes
              groupId={`${id}-code`}
              value={digits}
              label={t('code-label')}
              digitLabel={(position, total) => t('code-digit', { position, total })}
              invalid={codeIsWrong(problem)}
              describedBy={problem !== null ? `${id}-sent ${id}-problem` : `${id}-sent`}
              onChange={(next) => {
                setDigits(next);
                if (problem !== null) clearProblem();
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
        method="post"
        className="ac-f"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          sendCode(email.trim(), false);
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
            if (problem?.kind === 'email-invalid') clearProblem();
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
