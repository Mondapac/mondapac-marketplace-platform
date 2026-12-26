'use client';

import { Button, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { claimInvite } from '../referrals/invite-code.ts';
import { SignUpInvite, useSignUpInvite } from '../referrals/sign-up-invite.tsx';
import { ProblemBanner } from '../setup/problem-banner.tsx';
import { fieldErrorKeys, formErrorKey, type ErrorKey } from './messages-for-errors.ts';
import { forgetSignUp, recallSignUp } from './pending-sign-up.ts';
import { SignUpClosed } from './sign-up-closed.tsx';
import { useFocusFirstInvalid } from './use-focus-first-invalid.ts';
import { useThrottle } from './use-throttle.ts';

/**
 * The panel's own sign-up form, name and email, as on the public page (`/sell`): the way back for
 * "use another email" and "start again". The code page follows it (ADR-0071 decision 6). The closed
 * message stands in its place while the Market takes no new sellers (seller sign-up journey PR 0.4).
 */
export function SignUpForm({ open }: { readonly open: boolean }) {
  const t = useTranslations('identity');
  const formRef = useRef<HTMLFormElement>(null);
  const router = useRouter();
  const throttle = useThrottle();
  // Read here, so the code leaves the address bar also while sign-up is closed.
  const invite = useSignUpInvite();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  // Stays on while the browser leaves for the code page, so a second press starts nothing.
  const [pending, setPending] = useState(false);
  const [justClosed, setJustClosed] = useState(false);
  const [formError, setFormError] = useState<ErrorKey>(null);
  const [fieldErrors, setFieldErrors] = useState<Readonly<Record<string, string>>>({});

  const invalid = useMemo<Readonly<Record<string, string>>>(
    () => (formError ? { ...fieldErrors, '#form': formError.key } : fieldErrors),
    [formError, fieldErrors],
  );
  useFocusFirstInvalid(formRef, invalid);

  // Back from the code page to a page the browser kept: the form works again.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) setPending(false);
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || throttle.blocked) return;
    setPending(true);
    setFormError(null);
    setFieldErrors({});
    const address = email.trim();
    const result = await callApi<{ reference: string }>('POST', 'identity/seller/sign-up/code', {
      displayName: name.trim(),
      email: address,
    });
    if (result.ok) {
      claimInvite(address);
      // The same address again keeps the open sign-up: its first code may still be the one to use.
      const open = recallSignUp();
      if (open !== null && open.email.toLowerCase() !== address.toLowerCase()) forgetSignUp();
      // A page load, not a router push: the reference must not stay in the router's own state.
      window.location.assign(`/sign-up/code#${encodeURIComponent(result.body.reference)}`);
      return;
    }
    setPending(false);
    const { failure } = result;
    if (failure.code === 'validation.failed') {
      const fields = fieldErrorKeys(failure, ['name', 'email']);
      if (Object.keys(fields).length > 0) setFieldErrors(fields);
      else setFormError({ key: 'unknown' });
      return;
    }
    if (failure.code === 'seller-sign-up.closed') {
      setJustClosed(true);
      // The page reads the switch again, for its title.
      router.refresh();
      return;
    }
    if (failure.code === 'request.throttled')
      throttle.start(failure.details?.retryAfterSeconds ?? 60);
    setFormError(formErrorKey(failure));
  }

  if (!open || justClosed) return <SignUpClosed takeFocus={justClosed} />;

  return (
    <form
      ref={formRef}
      // Sent before the page's script runs, the name and email must not land in the URL.
      method="post"
      onSubmit={(event) => void submit(event)}
      noValidate
      className="flex flex-col gap-5"
    >
      <p className="text-sm text-fg-secondary">{t('sign-up.body')}</p>
      <SignUpInvite invite={invite} />
      {formError ? <ProblemBanner message={t(`error.${formError.key}`, formError.values)} /> : null}
      <TextField
        label={t('common.label.name')}
        name="name"
        autoComplete="name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        error={fieldErrors['name'] ? t(`error.${fieldErrors['name']}`) : undefined}
      />
      <TextField
        label={t('common.label.email')}
        type="email"
        name="email"
        autoComplete="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        error={fieldErrors['email'] ? t(`error.${fieldErrors['email']}`) : undefined}
      />
      <Button type="submit" block loading={pending} disabled={throttle.blocked}>
        {t('sign-up.action.submit')}
      </Button>
      <Link
        href="/sign-in"
        className="inline-flex min-h-11 items-center self-start text-sm text-link hover:underline"
      >
        {t('sign-up.action.sign-in')}
      </Link>
    </form>
  );
}
