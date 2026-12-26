'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../icons/icon.tsx';
import { useStore } from '../shell/store-context.tsx';
import { requestPasswordReset, resetPassword } from './customer-api.ts';
import { AcField, PasswordField } from './fields.tsx';
import { useLinkToken } from './link-token.ts';
import { usePasswordRules } from './password-rules.ts';

/** Why the new password was not saved, other than a link that cannot be used. */
type Refusal = 'too-short' | 'common' | 'identity' | 'length' | 'throttled' | 'failed';

/**
 * The page the mailed reset link opens (`ux.md` F3 steps 3 and 4, A6; identity design 3.5, 6.6,
 * 8.6 row 1): the token comes from the fragment and never reaches this site's server in a URL;
 * the customer chooses a new password. On success every session of the account has ended and none
 * is opened here (a second factor is never skipped): the page says so and leads to Log in. A link
 * that cannot be used (unknown, expired, used, replaced; one answer for every cause) offers a new
 * one for any address, with the same answer whether or not the address has an account. Sample
 * mode has no links: the page says the link cannot be used.
 */
export function ResetPassword() {
  const t = useTranslations('account.auth.reset');
  const auth = useTranslations('account.auth');
  const { live, checkSessionEnded } = useStore();
  const link = useLinkToken();
  const rules = usePasswordRules(live);
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [rejected, setRejected] = useState(false);
  const [done, setDone] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  // A refused password: the field says why, and the keyboard goes back to it.
  useLayoutEffect(() => {
    if (refusal !== null && refusal !== 'throttled' && refusal !== 'failed')
      form.current?.querySelector<HTMLElement>('input[name=password]')?.focus();
  }, [refusal]);
  // A new state moves the keyboard to its heading, so a screen reader hears what changed.
  useLayoutEffect(() => {
    if (done || rejected) heading.current?.focus({ preventScroll: true });
  }, [done, rejected]);

  if (link.state === 'checking')
    return (
      <Frame>
        <h1 className="ac-ah">{t('title')}</h1>
        <p role="status">{t('checking')}</p>
      </Frame>
    );
  if (done)
    return (
      <Frame>
        <h1 className="ac-ah" ref={heading} tabIndex={-1}>
          {t('done-title')}
        </h1>
        <div className="ac-note" role="status">
          <Icon name="check" />
          <span>{t('done-body')}</span>
        </div>
        <div className="ac-acts">
          <Link className="btn" href="/account">
            {auth('log-in')}
          </Link>
        </div>
      </Frame>
    );
  if (link.state === 'missing' || rejected || !live)
    return (
      <Frame>
        <h1 className="ac-ah" ref={heading} tabIndex={-1}>
          {t('rejected-title')}
        </h1>
        <NewLink live={live} />
      </Frame>
    );
  const token = link.token;
  const fieldError =
    refusal === 'too-short' || refusal === 'length'
      ? rules
        ? auth('sign-up.password-length', { min: rules.minLength, max: rules.maxLength })
        : auth('sign-up.password-length-unknown')
      : refusal === 'common'
        ? auth('sign-up.password-common')
        : refusal === 'identity'
          ? auth('sign-up.password-identity')
          : undefined;
  return (
    <Frame>
      <h1 className="ac-ah">{t('title')}</h1>
      <form
        method="post"
        ref={form}
        className="ac-f"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setRefusal(null);
          // The browser's count is only a first check; the API's count decides.
          if (rules && Array.from(password.normalize('NFKC')).length < rules.minLength)
            return setRefusal('too-short');
          setPending(true);
          void resetPassword(token, password).then((result) => {
            setPending(false);
            if (result.kind === 'ok') {
              setPassword('');
              // Every session of the reset account has ended: when this browser was signed in to
              // it, it now shows the guest state, as after Log out (Hassan, PR 1606 H-1).
              void checkSessionEnded();
              return setDone(true);
            }
            if (result.kind === 'throttled') return setRefusal('throttled');
            if (result.kind === 'invalid') {
              if (result.code === 'link.rejected') {
                setPassword('');
                return setRejected(true);
              }
              if (result.code === 'password.rejected') {
                const rule = result.details.rule;
                return setRefusal(
                  rule === 'common'
                    ? 'common'
                    : rule === 'contains-identity'
                      ? 'identity'
                      : 'length',
                );
              }
              if (result.code === 'validation.failed') return setRefusal('length');
            }
            setRefusal('failed');
          });
        }}
      >
        <p>{t('body')}</p>
        <PasswordField
          label={t('new-password')}
          name="password"
          autoComplete="new-password"
          value={password}
          onText={(text) => {
            setRefusal(null);
            setPassword(text);
          }}
          hint={
            rules
              ? auth('password-hint', { min: rules.minLength, max: rules.maxLength })
              : undefined
          }
          error={fieldError}
          required
        />
        {refusal === 'throttled' || refusal === 'failed' ? (
          <p className="ac-note ac-warn" role="alert">
            <Icon name="info" />
            <span>{t(refusal)}</span>
          </p>
        ) : null}
        <div>
          <button className="btn" type="submit" disabled={pending}>
            {pending ? t('saving') : t('submit')}
          </button>
        </div>
      </form>
    </Frame>
  );
}

function Frame({ children }: { readonly children: ReactNode }) {
  return (
    <div className="ac">
      <section className="ac-card ac-auth">
        <div className="ac-dc">{children}</div>
      </section>
    </div>
  );
}

/** "Link not usable": one explanation for every cause, and a new reset link for any address. */
function NewLink({ live }: { readonly live: boolean }) {
  const t = useTranslations('account.auth.reset');
  const auth = useTranslations('account.auth');
  const [email, setEmail] = useState('');
  const [state, setState] = useState<
    'idle' | 'pending' | 'sent' | 'throttled' | 'failed' | 'email-invalid'
  >('idle');
  return (
    <form
      method="post"
      className="ac-f"
      onSubmit={(event) => {
        event.preventDefault();
        if (!live) return setState('sent');
        if (state === 'pending') return;
        setState('pending');
        void requestPasswordReset(email.trim()).then((result) =>
          setState(
            result.kind === 'ok'
              ? 'sent'
              : result.kind === 'throttled'
                ? 'throttled'
                : result.kind === 'invalid' && result.code === 'validation.failed'
                  ? 'email-invalid'
                  : 'failed',
          ),
        );
      }}
    >
      <p>{t('rejected-body')}</p>
      <AcField
        label={auth('email')}
        name="email"
        type="email"
        autoComplete="email"
        value={email}
        onText={(text) => {
          if (state !== 'pending') setState('idle');
          setEmail(text);
        }}
        error={state === 'email-invalid' ? auth('sign-up.email-invalid') : undefined}
        required
      />
      <div className="ac-live" role="status">
        {state === 'sent' ? (
          <p className="ac-note">
            <Icon name="info" />
            <span>{auth('reset-sent')}</span>
          </p>
        ) : null}
      </div>
      {state === 'throttled' || state === 'failed' ? (
        <p className="ac-note ac-warn" role="alert">
          <Icon name="info" />
          <span>{auth(`reset-${state}`)}</span>
        </p>
      ) : null}
      <div>
        <button className="btn" type="submit" disabled={state === 'pending'}>
          {state === 'pending' ? auth('sending-link') : t('send-new')}
        </button>
      </div>
      <Link className="lnk" href="/account">
        {auth('back-to-log-in')}
      </Link>
    </form>
  );
}
