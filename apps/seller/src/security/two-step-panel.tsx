'use client';

import {
  ActionRow,
  Badge,
  Banner,
  Button,
  Card,
  CheckboxRow,
  OtpField,
  TextField,
  toast,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { FocusHeading } from '../auth/focus-heading.tsx';
import { SetupQr } from '../auth/setup-qr.tsx';
import { formErrorKey, type ErrorKey } from '../auth/messages-for-errors.ts';

type View =
  | { readonly kind: 'idle' }
  | { readonly kind: 'password' }
  | {
      readonly kind: 'secret';
      readonly challengeToken: string;
      readonly secret: string;
      readonly otpauthUri: string;
    }
  | { readonly kind: 'codes'; readonly codes: readonly string[]; readonly enrolled: boolean }
  | { readonly kind: 'remove' }
  | { readonly kind: 'regenerate' };

interface Enrolment {
  readonly challengeToken: string;
  readonly secret: string;
  readonly otpauthUri: string;
}

/** The secret as groups of four, for typing into an authenticator app. */
function grouped(secret: string): string {
  return secret.replace(/(.{4})(?=.)/g, '$1 ');
}

/**
 * Two-step verification for the signed-in seller (optional at launch). Off: password, then the
 * key with the first code, then the backup codes shown once. On: turn off, or get new backup
 * codes, each asking for a code. The secret and the codes live in memory only.
 */
export function TwoStepPanel({
  active,
  csrfToken,
  beforeApproval = false,
}: {
  readonly active: boolean;
  readonly csrfToken: string;
  /** The seller waits for its approval: it can turn two-step on, the rest opens with the approval. */
  readonly beforeApproval?: boolean;
}) {
  const t = useTranslations('security');
  const router = useRouter();
  const [view, setView] = useState<View>({ kind: 'idle' });
  const [value, setValue] = useState('');
  // A backup code instead of the app code (turn off, new backup codes).
  const [backup, setBackup] = useState(false);
  // A new key remounts the code boxes: they clear and the first one takes focus again.
  const [boxes, setBoxes] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ErrorKey>(null);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState<'key' | 'codes' | null>(null);
  const e = useTranslations('identity');

  function go(next: View) {
    setView(next);
    setValue('');
    setBackup(false);
    setBoxes((key) => key + 1);
    setError(null);
    setSaved(false);
    setCopied(null);
  }

  /** Runs one call; returns the body on success, and shows the failure on the form otherwise. */
  async function call<T>(path: string, body: unknown): Promise<T | null> {
    setPending(true);
    setError(null);
    const result = await callApi<T>('POST', `identity/seller/${path}`, body, csrfToken);
    setPending(false);
    if (result.ok) return result.body;
    if (result.failure.status === 401) {
      router.replace('/session-ended');
      return null;
    }
    const { code } = result.failure;
    if (code === 'challenge.rejected' && view.kind === 'secret') {
      // The enrolment challenge expired or was replaced: start again from the password.
      go({ kind: 'password' });
      setError({ key: 'second-factor.enrolment-expired' });
      return null;
    }
    // Keep what was typed when the call did not reach a verdict.
    if (code !== 'network' && code !== 'request.throttled') {
      setValue('');
      setBoxes((key) => key + 1);
    }
    setError(
      code === 'validation.failed'
        ? { key: 'validation.code.required' }
        : formErrorKey(result.failure),
    );
    return null;
  }

  const clean = (text: string) => text.replace(/[\s-]/g, '');

  async function start(event: FormEvent) {
    event.preventDefault();
    const body = await call<Enrolment>('second-factor/enrolment', { password: value });
    if (body) go({ kind: 'secret', ...body });
  }

  async function confirm(event?: FormEvent, typed = value) {
    event?.preventDefault();
    if (view.kind !== 'secret' || pending) return;
    const body = await call<{ recoveryCodes: string[] }>('second-factor/enrolment/confirm', {
      challengeToken: view.challengeToken,
      code: clean(typed),
    });
    if (body) go({ kind: 'codes', codes: body.recoveryCodes, enrolled: true });
  }

  async function remove(event?: FormEvent, typed = value) {
    event?.preventDefault();
    if (pending) return;
    const body = await call<unknown>('second-factor/remove', { code: clean(typed) });
    if (body) {
      go({ kind: 'idle' });
      toast.warning(t('remove.done'));
      router.refresh();
    }
  }

  async function regenerate(event?: FormEvent, typed = value) {
    event?.preventDefault();
    if (pending) return;
    const body = await call<{ recoveryCodes: string[] }>('second-factor/recovery-codes', {
      code: clean(typed),
    });
    if (body) go({ kind: 'codes', codes: body.recoveryCodes, enrolled: false });
  }

  async function copy(text: string, what: 'key' | 'codes') {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
    } catch {
      setCopied(null);
    }
  }

  function download(codes: readonly string[]) {
    const url = URL.createObjectURL(new Blob([`${codes.join('\n')}\n`], { type: 'text/plain' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'mondapac-recovery-codes.txt';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const problem = error ? (
    <Banner tone="critical">{e(`error.${error.key}`, error.values)}</Banner>
  ) : null;
  const form = (onSubmit: (event: FormEvent) => Promise<void>, children: ReactNode) => (
    <form
      method="post"
      onSubmit={(event) => void onSubmit(event)}
      noValidate
      className="flex max-w-(--mp-size-form-max) flex-col gap-4"
    >
      {problem}
      {children}
    </form>
  );
  /** The app code as one box per digit (sent when the last one is typed), or a backup code. */
  const codeField = (
    label: string,
    submit: (event?: FormEvent, typed?: string) => Promise<void>,
    allowBackup: boolean,
  ) => (
    <>
      {allowBackup && backup ? (
        <TextField
          key={`backup-${boxes}`}
          label={t('backup-label')}
          name="code"
          autoComplete="one-time-code"
          autoFocus
          dir="ltr"
          value={value}
          readOnly={pending}
          onChange={(event) => setValue(event.target.value)}
        />
      ) : (
        <OtpField
          key={`app-${boxes}`}
          label={label}
          digitLabel={(position, total) => t('code-digit', { position, total })}
          name="code"
          autoFocus
          readOnly={pending}
          onChange={setValue}
          onComplete={(full) => void submit(undefined, full)}
        />
      )}
      {allowBackup ? (
        <button
          type="button"
          disabled={pending}
          className="inline-flex min-h-12 items-center self-start text-sm text-link hover:underline"
          onClick={() => {
            setBackup(!backup);
            setValue('');
            setError(null);
            setBoxes((key) => key + 1);
          }}
        >
          {t(backup ? 'use-app' : 'use-backup')}
        </button>
      ) : null}
    </>
  );
  const cancel = (
    <Button type="button" variant="secondary" block onClick={() => go({ kind: 'idle' })}>
      {t('action.cancel')}
    </Button>
  );

  let body: ReactNode;
  if (view.kind === 'password') {
    body = form(
      start,
      <>
        <FocusHeading key={view.kind}>{t('password.title')}</FocusHeading>
        <p className="text-fg-secondary">{t('password.body')}</p>
        <TextField
          label={t('password.label')}
          type="password"
          name="password"
          autoComplete="current-password"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          showLabel={e('common.action.show-password')}
          hideLabel={e('common.action.hide-password')}
        />
        <Button type="submit" block loading={pending}>
          {t('action.verify')}
        </Button>
        {cancel}
      </>,
    );
  } else if (view.kind === 'secret') {
    body = form(
      confirm,
      <>
        <FocusHeading key={view.kind}>{t('secret.title')}</FocusHeading>
        <SetupQr
          uri={view.otpauthUri}
          label={t('secret.qr-label')}
          intro={t('secret.scan')}
          fallback={t('secret.cannot-scan')}
        />
        <span className="text-sm text-fg-muted">{t('secret.key-label')}</span>
        <code dir="ltr" className="font-mono text-base break-all">
          {grouped(view.secret)}
        </code>
        <div className="flex flex-wrap items-center gap-4">
          <Button type="button" variant="secondary" onClick={() => void copy(view.secret, 'key')}>
            {copied === 'key' ? t('action.copied') : t('action.copy')}
          </Button>
          {view.otpauthUri.startsWith('otpauth://') ? (
            <a
              href={view.otpauthUri}
              className="inline-flex min-h-12 items-center text-sm text-link hover:underline"
            >
              {t('secret.open-app')}
            </a>
          ) : null}
        </div>
        {codeField(t('secret.code-label'), confirm, false)}
        <Button type="submit" block loading={pending}>
          {t('action.confirm')}
        </Button>
        {cancel}
      </>,
    );
  } else if (view.kind === 'codes') {
    const { codes, enrolled } = view;
    body = (
      <div className="flex flex-col gap-4">
        <FocusHeading key={view.kind}>{t('codes.title')}</FocusHeading>
        <p className="text-fg-secondary">{t('codes.body')}</p>
        <ul
          dir="ltr"
          className="grid grid-cols-1 gap-2 rounded-md border border-border p-4 font-mono sm:grid-cols-2"
        >
          {codes.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => void copy(codes.join('\n'), 'codes')}
          >
            {copied === 'codes' ? t('action.copied') : t('action.copy')}
          </Button>
          <Button type="button" variant="secondary" onClick={() => download(codes)}>
            {t('action.download')}
          </Button>
          <Button type="button" variant="secondary" onClick={() => window.print()}>
            {t('action.print')}
          </Button>
        </div>
        <CheckboxRow
          label={t('codes.saved')}
          checked={saved}
          onChange={(event) => setSaved(event.target.checked)}
        />
        <Banner tone="info">{t('codes.once')}</Banner>
        {enrolled ? <Banner tone="info">{t('codes.ended-sessions')}</Banner> : null}
        <Button
          type="button"
          block
          disabled={!saved}
          onClick={() => {
            if (enrolled) {
              router.replace('/sign-in?notice=two-step-enabled');
            } else {
              go({ kind: 'idle' });
            }
            router.refresh();
          }}
        >
          {t(enrolled ? 'action.sign-in-again' : 'action.done')}
        </Button>
      </div>
    );
  } else if (view.kind === 'remove' || view.kind === 'regenerate') {
    const which = view.kind;
    body = form(
      which === 'remove' ? remove : regenerate,
      <>
        <FocusHeading key={view.kind}>{t(`${which}.title`)}</FocusHeading>
        <p className="text-fg-secondary">{t(`${which}.body`)}</p>
        {codeField(t(`${which}.label`), which === 'remove' ? remove : regenerate, true)}
        <Button type="submit" block loading={pending}>
          {t('action.confirm')}
        </Button>
        {cancel}
      </>,
    );
  } else {
    body = (
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-semibold">{t('heading')}</h2>
          <Badge tone={active ? 'success' : 'neutral'}>
            {t(active ? 'badge.on' : 'badge.off')}
          </Badge>
        </div>
        <p role="status" className="sr-only">
          {t(active ? 'status.on' : 'status.off')}
        </p>
        <p className="text-fg-secondary">{t('intro')}</p>
        {active && beforeApproval ? (
          <p className="text-fg-secondary">{t('before-approval')}</p>
        ) : active ? (
          <ActionRow>
            <Button type="button" variant="secondary" onClick={() => go({ kind: 'regenerate' })}>
              {t('action.new-codes')}
            </Button>
            <Button type="button" variant="secondary" onClick={() => go({ kind: 'remove' })}>
              {t('action.turn-off')}
            </Button>
          </ActionRow>
        ) : (
          <Button type="button" className="sm:self-start" onClick={() => go({ kind: 'password' })}>
            {t('action.turn-on')}
          </Button>
        )}
      </div>
    );
  }

  return <Card>{body}</Card>;
}
