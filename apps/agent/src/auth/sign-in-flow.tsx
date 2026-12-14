'use client';

import { Banner, Button, OtpColumn, OtpField, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { FocusHeading } from './focus-heading.tsx';
import { fieldErrorKeys, formErrorKey, type ErrorKey } from './messages-for-errors.ts';
import { ProblemBanner } from './problem-banner.tsx';
import { useFocusFirstInvalid } from './use-focus-first-invalid.ts';
import { useThrottle } from './use-throttle.ts';

export type SignInNotice = 'session-ended' | 'signed-out';

type PasswordStep = { code: string; challengeToken?: string };

/**
 * Agent sign-in (ADR-0045 decision 4): the password step, then the code step. The admin flow
 * without enrolment, without a password reset (the agent API has none yet) and without "keep me
 * signed in": an agent session is never persistent. The challenge token lives in this
 * component's memory only: never in the URL or in browser storage.
 */
export function SignInFlow({
  notice,
  supportEmail,
  returnTo = null,
}: {
  readonly notice: SignInNotice | null;
  /** Where an agent asks for help; it is part of several messages. */
  readonly supportEmail: string;
  /** The page to open after sign-in; checked by the server page (`safeReturnTo`). */
  readonly returnTo?: string | null;
}) {
  const [challenge, setChallenge] = useState<string | null>(null);
  const [ended, setEnded] = useState<ApiFailure | null>(null);
  useDocumentTitle(challenge !== null);
  if (challenge !== null) {
    return (
      <CodeStep
        challengeToken={challenge}
        supportEmail={supportEmail}
        returnTo={returnTo}
        onEnded={(failure) => {
          setEnded(failure);
          setChallenge(null);
        }}
      />
    );
  }
  return (
    <PasswordForm
      notice={notice}
      supportEmail={supportEmail}
      endedBy={ended}
      onCode={(token) => {
        setEnded(null);
        setChallenge(token);
      }}
    />
  );
}

function PasswordForm({
  notice,
  supportEmail,
  endedBy,
  onCode,
}: {
  readonly notice: SignInNotice | null;
  readonly supportEmail: string;
  /** Why the code step ended, when it did: the message and any wait show here. */
  readonly endedBy: ApiFailure | null;
  readonly onCode: (token: string) => void;
}) {
  const t = useTranslations('identity');
  const formRef = useRef<HTMLFormElement>(null);
  const throttle = useThrottle();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<ErrorKey>(() =>
    endedBy === null ? null : formErrorKey(endedBy),
  );
  const [fieldErrors, setFieldErrors] = useState<Readonly<Record<string, string>>>({});
  const focusKeys = useMemo(
    () => ({ ...fieldErrors, ...(formError ? { '#form': formError.key } : {}) }),
    [fieldErrors, formError],
  );
  useFocusFirstInvalid(formRef, focusKeys);
  useEffect(() => {
    if (endedBy?.code === 'second-factor.locked') {
      throttle.start(endedBy.details?.retryAfterSeconds ?? 60);
    }
    // Runs once, when the form appears after the code step.
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setFormError(null);
    setFieldErrors({});
    const result = await callApi<PasswordStep>('POST', 'identity/agent/sign-in', {
      email: email.trim(),
      password,
    });
    setPending(false);
    if (result.ok) {
      setPassword('');
      if (result.body.code === 'second-factor-required' && result.body.challengeToken) {
        onCode(result.body.challengeToken);
      } else {
        setFormError({ key: 'unknown' });
      }
      return;
    }
    const { failure } = result;
    if (failure.code === 'validation.failed') {
      setFieldErrors(fieldErrorKeys(failure, ['email', 'password']));
      return;
    }
    setPassword('');
    if (failure.code === 'request.throttled' || failure.code === 'second-factor.locked') {
      throttle.start(failure.details?.retryAfterSeconds ?? 60);
    }
    setFormError(formErrorKey(failure));
  }

  return (
    <form
      ref={formRef}
      // POST, so a submit before the scripts run never puts the password or code in the address.
      method="post"
      onSubmit={(event) => void submit(event)}
      noValidate
      className="flex flex-col gap-5"
    >
      {notice ? <Banner tone="info">{t(`sign-in.banner.${notice}`)}</Banner> : null}
      {formError ? (
        <ProblemBanner
          message={t(`error.${formError.key}`, { supportEmail, ...formError.values })}
        />
      ) : null}
      <TextField
        label={t('common.label.email')}
        type="email"
        name="email"
        autoComplete="username"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        error={fieldErrors['email'] ? t(`error.${fieldErrors['email']}`) : undefined}
      />
      <TextField
        label={t('common.label.password')}
        type="password"
        name="password"
        autoComplete="current-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        showLabel={t('common.action.show-password')}
        hideLabel={t('common.action.hide-password')}
        error={fieldErrors['password'] ? t(`error.${fieldErrors['password']}`) : undefined}
      />
      <Button type="submit" block loading={pending} disabled={throttle.blocked}>
        {t('sign-in.action.submit')}
      </Button>
      <p className="text-sm text-fg-muted">
        {t.rich('sign-in.help.forgot', { supportEmail, mail: mailLink(supportEmail) })}
      </p>
    </form>
  );
}

function CodeStep({
  challengeToken,
  supportEmail,
  returnTo,
  onEnded,
}: {
  readonly challengeToken: string;
  readonly supportEmail: string;
  readonly returnTo: string | null;
  readonly onEnded: (failure: ApiFailure) => void;
}) {
  const t = useTranslations('identity');
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const bodyId = useId();
  const [backup, setBackup] = useState(false);
  const [code, setCode] = useState('');
  // A new key clears the six boxes and puts focus back in the first one.
  const [boxes, setBoxes] = useState(0);
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<ErrorKey>(null);
  const [fieldErrors, setFieldErrors] = useState<Readonly<Record<string, string>>>({});
  const throttle = useThrottle();
  // A wrong code in the six boxes keeps focus in the first box (the banner is still announced).
  const focusKeys = useMemo(
    () => ({ ...fieldErrors, ...(formError && backup ? { '#form': formError.key } : {}) }),
    [fieldErrors, formError, backup],
  );
  useFocusFirstInvalid(formRef, focusKeys);

  async function submit(event: FormEvent) {
    event.preventDefault();
    await verify(code);
  }

  async function verify(entered: string) {
    if (pending || throttle.blocked) return;
    setPending(true);
    setFormError(null);
    setFieldErrors({});
    const result = await callApi<{ code: 'signed-in' }>('POST', 'identity/agent/second-factor', {
      challengeToken,
      // A code pasted from the app may carry spaces; a backup code may carry spaces or hyphens.
      code: entered.replace(/[\s-]/g, ''),
    });
    if (result.ok) {
      router.replace(returnTo ?? '/');
      router.refresh();
      return;
    }
    setPending(false);
    const { failure } = result;
    if (failure.code === 'validation.failed') {
      setFieldErrors(fieldErrorKeys(failure, ['code']));
      return;
    }
    setCode('');
    setBoxes((count) => count + 1);
    if (
      failure.code === 'challenge.rejected' ||
      failure.code === 'second-factor.locked' ||
      failure.code === 'account.disabled' ||
      failure.code === 'agent-access.suspended'
    ) {
      // The challenge is over: back to the password step, which says why.
      onEnded(failure);
      return;
    }
    if (failure.code === 'request.throttled') {
      throttle.start(failure.details?.retryAfterSeconds ?? 60);
    }
    setFormError(formErrorKey(failure));
  }

  return (
    <form
      ref={formRef}
      // POST, so a submit before the scripts run never puts the password or code in the address.
      method="post"
      onSubmit={(event) => void submit(event)}
      noValidate
      className="flex flex-col gap-5"
    >
      {/* The first field takes focus on arrival, not the heading (as in the admin panel); the
          field is described by the step's instructions, so a screen reader still reads them. */}
      <FocusHeading key={backup ? 'backup' : 'app'} takeFocus={false}>
        {t(backup ? 'two-step.title-backup' : 'two-step.title')}
      </FocusHeading>
      <p id={bodyId} className="text-fg-secondary">
        {t(backup ? 'two-step.body-backup' : 'two-step.body')}
      </p>
      {formError ? (
        <ProblemBanner
          message={t(`error.${formError.key}`, { supportEmail, ...formError.values })}
        />
      ) : null}
      {/* The button and the links line up with the six boxes (one column as wide as the row). */}
      <OtpColumn>
        {backup ? (
          <TextField
            label={t('two-step.label.backup-code')}
            name="code"
            autoComplete="one-time-code"
            autoFocus
            describedBy={bodyId}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            error={fieldErrors['code'] ? t(`error.${fieldErrors['code']}`) : undefined}
            dir="ltr"
          />
        ) : (
          <OtpField
            key={boxes}
            label={t('two-step.label.code')}
            digitLabel={(position, total) => t('two-step.label.digit', { position, total })}
            name="code"
            // On arrival and after a wrong code, the first box takes focus.
            autoFocus
            describedBy={bodyId}
            readOnly={pending}
            error={fieldErrors['code'] ? t(`error.${fieldErrors['code']}`) : undefined}
            onChange={setCode}
            onComplete={(complete) => void verify(complete)}
          />
        )}
        <Button type="submit" block loading={pending} disabled={throttle.blocked}>
          {t('two-step.action.verify')}
        </Button>
        <button
          type="button"
          className="self-start text-sm text-link hover:underline"
          onClick={() => {
            setBackup(!backup);
            setCode('');
            setFormError(null);
            setFieldErrors({});
          }}
        >
          {t(backup ? 'two-step.action.use-app' : 'two-step.action.use-backup')}
        </button>
        <p className="text-sm text-fg-muted">
          {t.rich('two-step.help.agent', { supportEmail, mail: mailLink(supportEmail) })}
        </p>
      </OtpColumn>
    </form>
  );
}

/** The support address as a link a phone can tap (the only way back in without a reset page). */
function mailLink(address: string) {
  return (chunks: ReactNode) => (
    <a href={`mailto:${address}`} className="text-link underline-offset-2 hover:underline">
      {chunks}
    </a>
  );
}

/** The document title follows the step: the sign-in title until the code step is shown. */
function useDocumentTitle(codeStep: boolean) {
  const t = useTranslations('identity');
  useEffect(() => {
    if (!codeStep) return undefined;
    const previous = document.title;
    document.title = t('two-step.page-title');
    return () => {
      document.title = previous;
    };
  }, [codeStep, t]);
}
