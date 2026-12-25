'use client';

import { Banner, Button, LinkButton, OtpColumn, OtpField, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { ProblemBanner } from '../setup/problem-banner.tsx';
import { FocusHeading } from './focus-heading.tsx';
import { useLinkToken } from './link-token.ts';
import { formErrorKey, passwordRuleKey, type ErrorKey } from './messages-for-errors.ts';
import { forgetSignUp, keepSignUp, recallSignUp, type PendingSignUp } from './pending-sign-up.ts';
import { SignUpClosed } from './sign-up-closed.tsx';
import { useFocusFirstInvalid } from './use-focus-first-invalid.ts';
import { useThrottle } from './use-throttle.ts';

const ROUTE = 'identity/seller/sign-up/code';

type CodeSignUp = Extract<PendingSignUp, { step: 'code' }>;
type PasswordSignUp = Extract<PendingSignUp, { step: 'password' }>;

type Step =
  | { readonly step: 'opening' }
  /** The reference could not be sent; it may still work. */
  | { readonly step: 'not-opened'; readonly failure: ApiFailure }
  | CodeSignUp
  | PasswordSignUp
  | { readonly step: 'exists' }
  /** Nothing here can go on: the person asks for a new code from the start. */
  | { readonly step: 'start-again' };

const inSeconds = (seconds: number): number => Date.now() + seconds * 1000;

/**
 * The seller panel's side of sign-up with an emailed code (ADR-0071 decision 6; seller sign-up
 * journey PR 1.2): the six digits, then the password, once, then the panel.
 *
 * The reference in the URL fragment is taken out of the address bar and posted once; the API swaps
 * it for a cookie of this browser. The step is kept for a reload (`pending-sign-up.ts`). A reference
 * that is refused falls back to the sign-up this tab still has open: a second press on the public
 * page within the resend gap gives a reference that opens nothing, while the first code still works.
 */
export function SignUpCode({
  rules,
}: {
  readonly rules: { readonly passwordMin: number; readonly passwordMax: number } | null;
}) {
  const router = useRouter();
  const [justClosed, setJustClosed] = useState(false);
  if (rules === null || justClosed) return <SignUpClosed takeFocus={justClosed} />;
  return (
    <SignUpSteps
      passwordMin={rules.passwordMin}
      passwordMax={rules.passwordMax}
      onClosed={() => {
        forgetSignUp();
        setJustClosed(true);
        // The page reads the switch again, for its title.
        router.refresh();
      }}
    />
  );
}

function SignUpSteps({
  passwordMin,
  passwordMax,
  onClosed,
}: {
  readonly passwordMin: number;
  readonly passwordMax: number;
  readonly onClosed: () => void;
}) {
  const t = useTranslations('identity');
  const link = useLinkToken();
  const [now, setNow] = useState<Step>({ step: 'opening' });
  // The reference works once, so it is sent once, also when React runs the effect twice.
  const sent = useRef(false);

  const go = useCallback((next: Step) => {
    if (next.step === 'code' || next.step === 'password') keepSignUp(next);
    else if (next.step !== 'opening' && next.step !== 'not-opened') forgetSignUp();
    setNow(next);
  }, []);

  const open = useCallback(
    async (reference: string) => {
      setNow({ step: 'opening' });
      const result = await callApi<{
        email: string;
        expiresInSeconds: number;
        resendAfterSeconds: number;
      }>('POST', `${ROUTE}/open`, { reference });
      if (result.ok) {
        const { email, expiresInSeconds, resendAfterSeconds } = result.body;
        go({
          step: 'code',
          email,
          codeEndsAt: inSeconds(expiresInSeconds),
          resendAt: inSeconds(resendAfterSeconds),
        });
        return;
      }
      const { failure } = result;
      if (failure.code === 'reference.rejected' || failure.code === 'validation.failed')
        go(recallSignUp() ?? { step: 'start-again' });
      else setNow({ step: 'not-opened', failure });
    },
    [go],
  );

  useEffect(() => {
    if (link.state === 'checking' || sent.current) return;
    sent.current = true;
    if (link.state === 'missing') go(recallSignUp() ?? { step: 'start-again' });
    else void open(link.token);
  }, [link, go, open]);

  switch (now.step) {
    case 'opening':
      return (
        <p role="status" className="text-fg-muted">
          {t('sign-up.code.opening')}
        </p>
      );
    case 'not-opened': {
      const error = formErrorKey(now.failure);
      return (
        <div className="flex flex-col gap-5">
          {error ? <Banner tone="critical">{t(`error.${error.key}`, error.values)}</Banner> : null}
          <Button
            type="button"
            block
            onClick={() => {
              if (link.state === 'present') void open(link.token);
            }}
          >
            {t('sign-up.code.action.try-again')}
          </Button>
        </div>
      );
    }
    case 'code':
      return <CodeStep current={now} onStep={go} onClosed={onClosed} />;
    case 'password':
      return (
        <PasswordStep
          current={now}
          passwordMin={passwordMin}
          passwordMax={passwordMax}
          onStep={go}
          onClosed={onClosed}
        />
      );
    case 'exists':
      return (
        <EndStep title={t('sign-up.exists.title')} body={t('sign-up.exists.body')}>
          <LinkButton href="/sign-in" className="w-full">
            {t('sign-up.exists.action')}
          </LinkButton>
          <TextLink href="/forgot-password">{t('sign-in.action.forgot')}</TextLink>
        </EndStep>
      );
    case 'start-again':
      return (
        <EndStep title={t('sign-up.start-again.title')} body={t('sign-up.start-again.body')}>
          <p className="text-sm text-fg-muted">{t('sign-up.start-again.help')}</p>
          <LinkButton href="/sign-up" className="w-full">
            {t('sign-up.start-again.action')}
          </LinkButton>
          <TextLink href="/sign-in">{t('sign-up.action.sign-in')}</TextLink>
        </EndStep>
      );
  }
}

/** A link with room for a finger (44 px). */
function TextLink({ href, children }: { readonly href: string; readonly children: ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center self-start text-sm text-link hover:underline"
    >
      {children}
    </Link>
  );
}

function EndStep({
  title,
  body,
  children,
}: {
  readonly title: string;
  readonly body: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-5">
      <FocusHeading>{title}</FocusHeading>
      <p className="text-fg-secondary">{body}</p>
      {children}
    </div>
  );
}

/** The document's title while a step is shown. */
function useStepTitle(title: string): void {
  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => {
      document.title = previous;
    };
  }, [title]);
}

/** This device's clock, a tick a second while `until` is ahead; right again after a sleep. */
function useClock(until: number): number {
  const [now, setNow] = useState(() => Date.now());
  const running = now < until;
  useEffect(() => {
    if (!running) return undefined;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [running, until]);
  return now;
}

/** `0:32`, the same in every language. */
const clockText = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

function CodeStep({
  current,
  onStep,
  onClosed,
}: {
  readonly current: CodeSignUp;
  readonly onStep: (next: Step) => void;
  readonly onClosed: () => void;
}) {
  const t = useTranslations('identity');
  const bodyId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const throttle = useThrottle();
  const [code, setCode] = useState('');
  // A new key clears the six boxes and puts the focus in the first one.
  const [boxes, setBoxes] = useState(0);
  const [checking, setChecking] = useState(false);
  const [sending, setSending] = useState(false);
  const [resent, setResent] = useState(false);
  /** No try is left for this code, or the API says it ended. */
  const [spent, setSpent] = useState<'exhausted' | 'expired' | null>(null);
  const [locked, setLocked] = useState<number | null>(null);
  const [problem, setProblem] = useState<ErrorKey>(null);
  // Of two checks of one code at once, one is refused: the second never leaves.
  const busy = useRef(false);
  useStepTitle(t('sign-up.code.page-title'));

  const now = useClock(Math.max(current.codeEndsAt, current.resendAt));
  const wait = Math.max(0, Math.ceil((current.resendAt - now) / 1000));
  const ended = spent ?? (now >= current.codeEndsAt ? 'expired' : null);

  const attention = locked !== null ? 'locked' : ended;
  useEffect(() => {
    // The boxes are gone: the message that says why takes the focus.
    if (attention !== null)
      formRef.current?.querySelector<HTMLElement>('[data-form-problem]')?.focus();
  }, [attention]);

  function clearBoxes() {
    setCode('');
    setBoxes((count) => count + 1);
  }

  async function check(entered: string) {
    if (busy.current || throttle.blocked) return;
    if (entered.length !== 6) {
      setProblem({ key: 'email-code.format' });
      return;
    }
    busy.current = true;
    setChecking(true);
    setProblem(null);
    setResent(false);
    const result = await callApi<
      | { code: 'password-required'; email: string; windowSeconds: number }
      | { code: 'account-exists' }
    >('POST', `${ROUTE}/verify`, { code: entered });
    busy.current = false;
    if (result.ok) {
      onStep(
        result.body.code === 'account-exists'
          ? { step: 'exists' }
          : {
              step: 'password',
              email: result.body.email,
              endsAt: inSeconds(result.body.windowSeconds),
            },
      );
      return;
    }
    setChecking(false);
    clearBoxes();
    const { failure } = result;
    switch (failure.code) {
      case 'code.invalid':
        setProblem({
          key: 'email-code.invalid',
          values: { count: failure.details?.attemptsLeft ?? 1 },
        });
        return;
      case 'code.attempts-exhausted':
        setSpent('exhausted');
        return;
      case 'code.expired':
        setSpent('expired');
        return;
      case 'code.locked':
        forgetSignUp();
        setLocked(Math.max(1, Math.ceil((failure.details?.retryAfterSeconds ?? 24 * 3600) / 3600)));
        return;
      case 'validation.failed':
        setProblem({ key: 'email-code.format' });
        return;
      default:
        if (failure.code === 'request.throttled')
          throttle.start(failure.details?.retryAfterSeconds ?? 60);
        setProblem(formErrorKey(failure));
    }
  }

  async function sendAgain() {
    if (busy.current || wait > 0) return;
    busy.current = true;
    setSending(true);
    setProblem(null);
    setResent(false);
    const result = await callApi<{ expiresInSeconds: number; resendAfterSeconds: number }>(
      'POST',
      `${ROUTE}/resend`,
      {},
    );
    busy.current = false;
    setSending(false);
    if (result.ok) {
      setSpent(null);
      setResent(true);
      clearBoxes();
      onStep({
        ...current,
        codeEndsAt: inSeconds(result.body.expiresInSeconds),
        resendAt: inSeconds(result.body.resendAfterSeconds),
      });
      return;
    }
    const { failure } = result;
    if (failure.code === 'code.expired') onStep({ step: 'start-again' });
    else if (failure.code === 'seller-sign-up.closed') onClosed();
    else setProblem(formErrorKey(failure));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void check(code);
  }

  const heading = (
    // The first box takes the focus on arrival; it is described by the text under this heading.
    <FocusHeading takeFocus={false}>{t('sign-up.code.title')}</FocusHeading>
  );
  if (locked !== null)
    return (
      <form ref={formRef} className="flex flex-col gap-5">
        {heading}
        <ProblemBanner message={t('error.email-code.locked', { hours: locked })} />
        <TextLink href="/sign-up">{t('sign-up.code.action.other-email')}</TextLink>
        <TextLink href="/sign-in">{t('sign-up.action.sign-in')}</TextLink>
      </form>
    );

  const again = (
    <Button
      type="button"
      variant={ended === null ? 'secondary' : 'primary'}
      block
      loading={sending}
      disabled={wait > 0 || checking}
      onClick={() => void sendAgain()}
    >
      {wait > 0
        ? t('sign-up.code.action.send-in', { time: clockText(wait) })
        : t('sign-up.code.action.send')}
    </Button>
  );
  return (
    <form ref={formRef} onSubmit={submit} noValidate className="flex flex-col gap-5">
      {heading}
      <p id={bodyId} className="text-fg-secondary">
        {t.rich('sign-up.code.body', {
          email: current.email,
          b: (chunks) => <bdi className="font-semibold break-words text-fg">{chunks}</bdi>,
        })}{' '}
        {ended === null
          ? t('sign-up.code.works', {
              minutes: Math.max(1, Math.ceil((current.codeEndsAt - now) / 60_000)),
            })
          : null}
      </p>
      {problem ? <ProblemBanner message={t(`error.${problem.key}`, problem.values)} /> : null}
      {ended !== null ? <ProblemBanner message={t(`error.email-code.${ended}`)} /> : null}
      <OtpColumn>
        {ended === null ? (
          <>
            <OtpField
              key={boxes}
              label={t('sign-up.code.label')}
              digitLabel={(position, total) => t('two-step.label.digit', { position, total })}
              name="code"
              autoFocus
              describedBy={bodyId}
              readOnly={checking}
              onChange={setCode}
              onComplete={(complete) => void check(complete)}
            />
            <Button type="submit" block loading={checking} disabled={throttle.blocked || sending}>
              {t('sign-up.code.action.continue')}
            </Button>
          </>
        ) : null}
        {again}
        <div role="status" className="text-sm text-fg-secondary empty:hidden">
          {resent ? t('sign-up.code.resent') : null}
        </div>
        <p className="text-sm text-fg-muted">{t('sign-up.code.help')}</p>
        <TextLink href="/sign-up">{t('sign-up.code.action.other-email')}</TextLink>
      </OtpColumn>
    </form>
  );
}

function PasswordStep({
  current,
  passwordMin,
  passwordMax,
  onStep,
  onClosed,
}: {
  readonly current: PasswordSignUp;
  readonly passwordMin: number;
  readonly passwordMax: number;
  readonly onStep: (next: Step) => void;
  readonly onClosed: () => void;
}) {
  const t = useTranslations('identity');
  const router = useRouter();
  const bodyId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const throttle = useThrottle();
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ErrorKey>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const busy = useRef(false);
  useStepTitle(t('sign-up.password.page-title'));

  // A new object after every refusal, so the same message moves the focus again.
  const invalid = useMemo<Record<string, string>>(
    () => ({
      ...(passwordError ? { password: passwordError } : {}),
      ...(error ? { '#form': error.key } : {}),
    }),
    [passwordError, error],
  );
  useFocusFirstInvalid(formRef, invalid);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current || throttle.blocked) return;
    busy.current = true;
    setPending(true);
    setError(null);
    setPasswordError(null);
    const result = await callApi<{ code: 'signed-in' }>('POST', `${ROUTE}/password`, { password });
    if (result.ok) {
      forgetSignUp();
      // The panel's first page sends a new seller to the application.
      router.replace('/');
      router.refresh();
      return;
    }
    busy.current = false;
    setPending(false);
    const { failure } = result;
    switch (failure.code) {
      case 'password.rejected':
        setPasswordError(passwordRuleKey(failure));
        return;
      case 'validation.failed':
        setPasswordError('validation.password.required');
        return;
      case 'account-exists':
        onStep({ step: 'exists' });
        return;
      case 'code.expired':
        onStep({ step: 'start-again' });
        return;
      case 'seller-sign-up.closed':
        onClosed();
        return;
      case 'request.busy':
        setError({ key: 'accept.busy' });
        return;
      default:
        if (failure.code === 'request.throttled')
          throttle.start(failure.details?.retryAfterSeconds ?? 60);
        setError(formErrorKey(failure));
    }
  }

  return (
    <form
      ref={formRef}
      onSubmit={(event) => void submit(event)}
      noValidate
      className="flex flex-col gap-5"
    >
      <FocusHeading takeFocus={false}>{t('sign-up.password.title')}</FocusHeading>
      <p id={bodyId} className="text-fg-secondary">
        {t.rich('sign-up.password.body', {
          email: current.email,
          b: (chunks) => <bdi className="font-semibold break-words text-fg">{chunks}</bdi>,
        })}
      </p>
      {error ? <ProblemBanner message={t(`error.${error.key}`, error.values)} /> : null}
      {/* For password managers: which account the new password belongs to (identity ux A6). */}
      <input type="email" autoComplete="username" value={current.email} readOnly hidden />
      <TextField
        label={t('common.label.password')}
        type="password"
        name="new-password"
        autoComplete="new-password"
        autoFocus
        describedBy={bodyId}
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        showLabel={t('common.action.show-password')}
        hideLabel={t('common.action.hide-password')}
        help={t('sign-up.password.help', { min: passwordMin })}
        error={
          passwordError
            ? t(`error.${passwordError}`, { min: passwordMin, max: passwordMax })
            : undefined
        }
      />
      <Button type="submit" block loading={pending} disabled={throttle.blocked}>
        {t('sign-up.password.action')}
      </Button>
    </form>
  );
}
