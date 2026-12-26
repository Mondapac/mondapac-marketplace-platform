'use client';

import { useEffect, useState } from 'react';
import {
  giveMarketingConsent,
  signUpWithCode,
  startEmailCode,
  verifyEmailCode,
  type ApiResult,
  type EmailCodeSource,
} from './customer-api.ts';
import {
  clearPendingCode,
  keepPendingCode,
  type CodeForm,
  type PendingCode,
} from './pending-code.ts';

export type CodeStep = 'email' | 'code' | 'welcome';

/** What the last call said, as the step words it. `locked` carries its wait in hours. */
export type CodeProblem =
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

/** What the buyer got done: a code was asked for, a code was right, a new account was made. */
export type CodeProgress = 'requested' | 'confirmed' | 'created';

/** The kinds of problem that lie in the digits; the others leave the boxes as they are. */
const IN_DIGITS: ReadonlySet<CodeProblem['kind']> = new Set([
  'invalid',
  'format',
  'exhausted',
  'expired',
]);
export const codeIsWrong = (problem: CodeProblem | null): boolean =>
  problem !== null && IN_DIGITS.has(problem.kind);

/** Whole hours to show for a lock, rounded up, at least one. */
const hoursOf = (seconds: number | undefined): number =>
  Math.max(1, Math.ceil((seconds ?? 24 * 3600) / 3600));

/** Maps a refused call to what the step says. */
function refusalOf(result: ApiResult<unknown>, step: CodeStep): CodeProblem {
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

/**
 * The emailed-code sign-in without its look: which step it is on, what went wrong and the calls that
 * move it. The log-in form (./email-code-sign-in.tsx) and the sign-up popup
 * (../popup/sign-up-popup.tsx) draw it. `startWith` is a request that may still be answered: the
 * code step opens at once. `source` says where on the site the form is.
 */
export function useEmailCode({
  form,
  startWith,
  startEmail,
  source,
  finishSignIn,
  onSignedIn,
  onUnavailable,
  onProgress,
}: {
  readonly form: CodeForm;
  readonly startWith: PendingCode | null;
  /** What the email field starts with when nothing was asked for yet. */
  readonly startEmail?: string | undefined;
  readonly source?: EmailCodeSource | undefined;
  /** Reads the session the API just opened and sets the signed-in customer. */
  readonly finishSignIn: () => Promise<'ok' | 'failed'>;
  readonly onSignedIn: () => void;
  /** The Market has no code sign-in. */
  readonly onUnavailable: (email: string) => void;
  readonly onProgress?: ((done: CodeProgress) => void) | undefined;
}) {
  const [step, setStep] = useState<CodeStep>(startWith === null ? 'email' : 'code');
  const [email, setEmail] = useState(startWith?.email ?? startEmail ?? '');
  const [digits, setDigits] = useState('');
  const [problem, setProblem] = useState<CodeProblem | null>(null);
  const [pending, setPending] = useState(false);
  // Seconds until "Send a new code" works, and what the last send said.
  const [wait, setWait] = useState(startWith?.resendIn ?? 0);
  const [resent, setResent] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [readyNote, setReadyNote] = useState(false);
  // The address the Welcome step creates the account for (the API's own answer).
  const [welcomeEmail, setWelcomeEmail] = useState('');

  // The resend countdown: a tick a second; the live region speaks only when it reaches zero.
  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => {
      setWait((left) => left - 1);
      if (wait === 1) setReadyNote(true);
    }, 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  /** Asks for a code (first time or "Send a new code") and opens the code step. */
  function sendCode(to: string, again: boolean) {
    if (to === '') return setProblem({ kind: 'email-invalid' });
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
        onProgress?.('requested');
        return;
      }
      setResent('idle');
      if (result.kind === 'invalid' && result.code === 'email-code.unavailable')
        return onUnavailable(to);
      // A refused "again" keeps the buyer on the code step with the message.
      setProblem(refusalOf(result, step));
    });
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
        onProgress?.('confirmed');
        return;
      }
      if (result.kind === 'ok') {
        onProgress?.('confirmed');
        const done = await finishSignIn();
        setPending(false);
        if (done === 'ok') onSignedIn();
        else setProblem({ kind: 'failed' });
        return;
      }
      setPending(false);
      const next = refusalOf(result, step);
      setProblem(next);
      // No code of this request works any more: a reload starts from the email.
      if (['expired', 'exhausted', 'locked', 'disabled'].includes(next.kind))
        clearPendingCode(form);
      // A wrong code is retyped from the start.
      if (next.kind === 'invalid') setDigits('');
    });
  }

  function createAccount(firstName: string, marketing: boolean) {
    if (pending) return;
    setProblem(null);
    setPending(true);
    void signUpWithCode(firstName.trim(), source).then(async (result) => {
      if (result.kind !== 'ok') {
        setPending(false);
        const next = refusalOf(result, step);
        if (next.kind === 'expired') {
          // The window closed: start again from the email, with the reason said there.
          clearPendingCode(form);
          setStep('email');
          setDigits('');
        }
        setProblem(next);
        return;
      }
      onProgress?.('created');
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

  return {
    step,
    email,
    setEmail,
    digits,
    setDigits,
    problem,
    clearProblem: () => setProblem(null),
    pending,
    wait,
    resent,
    readyNote,
    welcomeEmail,
    sendCode,
    check,
    createAccount,
    changeEmail,
  };
}
