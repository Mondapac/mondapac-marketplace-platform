'use client';

import { Button, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { FocusHeading } from './focus-heading.tsx';
import { useLinkToken } from './link-token.ts';
import { formErrorKey } from './messages-for-errors.ts';
import { ProblemBanner } from './problem-banner.tsx';
import { RecoveryCodes, SetupKey } from './second-factor-setup.tsx';

interface Enrolment {
  readonly challengeToken: string;
  readonly secret: string;
  readonly otpauthUri: string;
}

const STEPS = ['password', 'secret', 'codes'] as const;
type Step = (typeof STEPS)[number];
/** Why no more code can be entered: the link is used up, so only a new sign-in mails another. */
type Ended = 'attempt' | 'locked';
type Problem = { key: string; values?: Record<string, string | number> };

/**
 * Setting two-step verification up again after a reset, from the mailed link (identity ux A8 and
 * F6 step 7; Hassan 6): the account's password first, then the app's key and first code, then the
 * ten recovery codes shown once. The link's token, the challenge, the secret and the codes live in
 * memory only: never in the URL, storage or a log. No session is opened; the admin then signs in.
 */
export function SecondFactorEnrolmentFlow() {
  const t = useTranslations('identity');
  const router = useRouter();
  const link = useLinkToken();
  const inFlight = useRef(false);
  const [step, setStep] = useState<Step>('password');
  const [rejected, setRejected] = useState(false);
  const [ended, setEnded] = useState<Ended | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<readonly string[]>([]);

  /** One request at a time, even when a button is pressed twice before a render. */
  async function single(task: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    try {
      await task();
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  function fail(failure: ApiFailure) {
    if (failure.code === 'link.rejected') {
      setEnrolment(null);
      setPassword('');
      setRejected(true);
      return;
    }
    if (failure.code === 'request.busy' || failure.code === 'access.unavailable') {
      setProblem({ key: 'accept.busy' });
      return;
    }
    setProblem(formErrorKey(failure) ?? { key: 'unknown' });
  }

  async function start(event: FormEvent) {
    event.preventDefault();
    if (link.state !== 'present') return;
    setPasswordError(password === '' ? 'validation.password.required' : null);
    if (password === '') return;
    await single(async () => {
      const result = await callApi<Enrolment & { code: string; expiresAt: string }>(
        'POST',
        'identity/admin/second-factor/enrolment',
        { token: link.token, password },
      );
      if (result.ok) {
        const { challengeToken, secret, otpauthUri } = result.body;
        setEnrolment({ challengeToken, secret, otpauthUri });
        setPassword('');
        setCode('');
        setCodeError(null);
        setStep('secret');
        return;
      }
      if (result.failure.code === 'credentials.invalid') {
        setPasswordError('enrol.password-incorrect');
        return;
      }
      fail(result.failure);
    });
  }

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (enrolment === null) return;
    const normalised = code.replace(/\s/g, '');
    setCodeError(normalised === '' ? 'validation.code.required' : null);
    if (normalised === '') return;
    await single(async () => {
      const result = await callApi<{ code: string; recoveryCodes: string[] }>(
        'POST',
        'identity/admin/second-factor/enrolment/confirm',
        { challengeToken: enrolment.challengeToken, code: normalised },
      );
      if (result.ok) {
        setRecoveryCodes(result.body.recoveryCodes);
        setEnrolment(null);
        setCode('');
        setStep('codes');
        return;
      }
      const { failure } = result;
      if (failure.code === 'second-factor.invalid') {
        setCodeError('second-factor.code-rejected');
        return;
      }
      if (failure.code === 'validation.failed') {
        setCodeError('validation.code.required');
        return;
      }
      // The attempt ended (expired, or too many wrong codes). The API used the link up when it
      // accepted the password, so asking for the password again could never work.
      if (failure.code === 'challenge.rejected' || failure.code === 'second-factor.locked') {
        setEnrolment(null);
        setCode('');
        setEnded(failure.code === 'challenge.rejected' ? 'attempt' : 'locked');
        return;
      }
      fail(failure);
    });
  }

  if (link.state === 'checking') {
    return (
      <p role="status" className="text-fg-muted">
        {t('enrol.status.checking')}
      </p>
    );
  }
  if (link.state === 'missing' || rejected) {
    return (
      <div className="flex flex-col gap-5">
        <FocusHeading>{t('link.title.rejected')}</FocusHeading>
        <p className="text-fg-secondary">{t('enrol.rejected.body')}</p>
        <Link href="/sign-in" className="text-sm text-link hover:underline">
          {t('common.action.back-to-sign-in')}
        </Link>
      </div>
    );
  }

  if (ended !== null) {
    return (
      <div className="flex flex-col gap-5">
        <FocusHeading>{t('enrol.ended.title')}</FocusHeading>
        <p className="text-fg-secondary">
          {ended === 'locked' ? t('error.second-factor.locked') : t('enrol.ended.body')}
        </p>
        <Link href="/sign-in" className="text-sm text-link hover:underline">
          {t('common.action.back-to-sign-in')}
        </Link>
      </div>
    );
  }

  const stepLabel = t('enrol.step', { current: STEPS.indexOf(step) + 1, total: STEPS.length });
  const problemMessage = problem === null ? null : t(`error.${problem.key}`, problem.values);

  if (step === 'password') {
    return (
      <form
        method="post"
        onSubmit={(event) => void start(event)}
        noValidate
        className="flex flex-col gap-5"
      >
        <p className="text-sm text-fg-muted">{stepLabel}</p>
        <FocusHeading takeFocus={false}>{t('enrol.password.title')}</FocusHeading>
        <p className="text-fg-secondary">{t('enrol.password.body')}</p>
        {problemMessage ? <ProblemBanner message={problemMessage} /> : null}
        <TextField
          label={t('common.label.password')}
          type="password"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          showLabel={t('common.action.show-password')}
          hideLabel={t('common.action.hide-password')}
          error={passwordError ? t(`error.${passwordError}`) : undefined}
        />
        <Button type="submit" block loading={pending}>
          {t('accept.action.continue')}
        </Button>
      </form>
    );
  }

  if (step === 'secret' && enrolment !== null) {
    return (
      <form
        method="post"
        onSubmit={(event) => void confirm(event)}
        noValidate
        className="flex flex-col gap-5"
      >
        <p className="text-sm text-fg-muted">{stepLabel}</p>
        <FocusHeading>{t('enrol.secret.title')}</FocusHeading>
        <p className="text-fg-secondary">{t('accept.secret.body')}</p>
        {problemMessage ? <ProblemBanner message={problemMessage} /> : null}
        <SetupKey secret={enrolment.secret} otpauthUri={enrolment.otpauthUri} />
        <TextField
          label={t('two-step.label.code')}
          name="code"
          autoComplete="one-time-code"
          inputMode="numeric"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          error={codeError ? t(`error.${codeError}`) : undefined}
        />
        <p className="text-sm text-fg-muted">{t('accept.secret.required')}</p>
        <Button type="submit" block loading={pending}>
          {t('two-step.action.verify')}
        </Button>
      </form>
    );
  }

  return (
    <RecoveryCodes
      codes={recoveryCodes}
      step={stepLabel}
      onDone={() => router.replace('/sign-in?notice=two-step-ready')}
    />
  );
}
