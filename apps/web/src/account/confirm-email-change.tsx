'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../icons/icon.tsx';
import { useStore } from '../shell/store-context.tsx';
import { useSupportEmail } from '../shell/support-email.tsx';
import { confirmEmailChange } from './customer-api.ts';
import { PasswordField } from './fields.tsx';
import { useLinkToken } from './link-token.ts';

/** Why the change was not confirmed, other than a link that cannot be used. */
type Refusal = 'wrong' | 'throttled' | 'failed';

/**
 * The page the link mailed to a new sign-in email opens, after support was asked to change a
 * customer's email (customers admin email change; identity `email-change/confirm`). The token comes
 * from the fragment and never reaches this site's server in a URL; the customer types the
 * account's password. On success the sign-in email is swapped, every session of the account has
 * ended and none is opened here: the page says so and leads to Log in with the new address. A link
 * that cannot be used (unknown, expired, used, replaced, cancelled; one answer for every cause)
 * cannot be sent again from here, since only support starts a change: the page offers the support
 * email (the Help contact page is not built yet; Reza, PR 1608 C1).
 * Sample mode has no links: the page says the link cannot be used.
 */
export function ConfirmEmailChange() {
  const t = useTranslations('account.auth.email-change');
  const auth = useTranslations('account.auth');
  const supportEmail = useSupportEmail();
  const { live, checkSessionEnded } = useStore();
  const link = useLinkToken();
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [rejected, setRejected] = useState(false);
  const [done, setDone] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  // A wrong password: the field says so, and the keyboard goes back to it.
  useLayoutEffect(() => {
    if (refusal === 'wrong')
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
        <p>{t('rejected-body')}</p>
        <div>
          <a className="btn" href={`mailto:${supportEmail}`}>
            {t('contact', { email: supportEmail })}
          </a>
        </div>
        <Link className="lnk" href="/account">
          {auth('log-in')}
        </Link>
      </Frame>
    );
  const token = link.token;
  return (
    <Frame>
      <h1 className="ac-ah">{t('title')}</h1>
      <form
        method="post"
        ref={form}
        className="ac-f"
        onSubmit={(event) => {
          event.preventDefault();
          if (pending) return;
          setRefusal(null);
          setPending(true);
          void confirmEmailChange(token, password).then((result) => {
            setPending(false);
            if (result.kind === 'ok') {
              setPassword('');
              // Every session of the account has ended: when this browser was signed in to it,
              // it now shows the guest state, as after Log out.
              void checkSessionEnded();
              return setDone(true);
            }
            if (result.kind === 'signed-out' && result.code === 'credentials.invalid')
              return setRefusal('wrong');
            if (result.kind === 'throttled') return setRefusal('throttled');
            if (result.kind === 'invalid' && result.code === 'link.rejected') {
              setPassword('');
              return setRejected(true);
            }
            setRefusal('failed');
          });
        }}
      >
        <p>{t('body')}</p>
        <p className="ac-note ac-warn">
          <Icon name="info" />
          <span>
            {t.rich('not-you', {
              email: supportEmail,
              mail: (chunks) => <a href={`mailto:${supportEmail}`}>{chunks}</a>,
            })}
          </span>
        </p>
        <PasswordField
          label={auth('password')}
          name="password"
          autoComplete="current-password"
          value={password}
          onText={(text) => {
            if (refusal === 'wrong') setRefusal(null);
            setPassword(text);
          }}
          error={refusal === 'wrong' ? t('wrong') : undefined}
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
            {pending ? t('confirming') : t('submit')}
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
