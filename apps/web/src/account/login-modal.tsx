'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { isolate } from '../i18n/bidi.ts';
import { Icon } from '../icons/icon.tsx';
import { clearSignUpMarker } from '../popup/sign-up-marker.ts';
import { useStore } from '../shell/store-context.tsx';
import type { CheckoutCustomer } from '../storefront/types.ts';
import { AuthForms } from './auth-forms.tsx';
import { clearFollowIntent, readFollowIntent } from './follow-button.tsx';
import { codeSourceOf } from './login-reason.ts';
import { useDialog } from './use-dialog.ts';

/**
 * The log-in dialog (header Log in, the rail's My Account, the Account tab signed out): Log in,
 * Create account and Forgot password. On the phone and tablet layout (below 900px) it is a side
 * drawer in the cart drawer's frame, opening from the same edge (the right, the left in RTL); at
 * the desktop layout it is the centred dialog. The CSS alone switches the frame, so a rotation
 * keeps the step and what was typed. Steps after the first show a back arrow beside the title.
 * Signing in closes it and the buyer stays on the page they were on (john, 15 Dec 2026), at every
 * width; a Follow that waited for the sign-in goes back to its page. Sample: it signs in to
 * `customer` until customer sessions are wired.
 * Opened for something that needs an account (`loginReason`), the first step says what it is for.
 */
export function LoginModal({ customer }: { readonly customer: CheckoutCustomer }) {
  const t = useTranslations('account.auth');
  const router = useRouter();
  const locale = useLocale();
  const {
    loginOpen: open,
    setLoginOpen,
    loginReason: reason,
    setCustomer,
    live,
    signIn,
    finishCodeSignIn,
  } = useStore();
  const [mounted, setMounted] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const close = () => setLoginOpen(false);
  // Leaving without signing in drops a follow that waited for the sign-in.
  const dismiss = () => {
    clearFollowIntent();
    // The sign-up popup sent them here: a later log-in is not its doing.
    if (reason?.for === 'popup') clearSignUpMarker();
    close();
  };
  useEffect(() => setMounted(true), []);
  // An address that came along is filled in: the password is what is left to type.
  const password = reason?.for === 'popup' && reason.way === 'login' && reason.email !== '';
  useDialog(open, dismiss, panel, (root) =>
    root.querySelector(password ? 'input[name=password]' : 'input'),
  );

  if (!mounted) return null;
  const source = codeSourceOf(reason);
  const intro =
    reason === null || reason.for === 'pay' || reason.for === 'popup' || reason.for === 'one-tap'
      ? undefined
      : {
          title:
            reason.for === 'follow' || reason.for === 'join'
              ? t(`why.${reason.for}.title`, { store: isolate(reason.store, locale) })
              : t(`why.${reason.for}.title`),
          note: (
            <p className="ac-why" id="login-why">
              {t(`why.${reason.for}.text`)}
            </p>
          ),
        };
  return createPortal(
    <div className={open ? 'amw open' : 'amw'}>
      <div className="amscrim" onClick={dismiss} />
      <div className="ambox">
        <div
          className="amdlg"
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-labelledby="login-title"
          aria-describedby={intro === undefined ? undefined : 'login-why'}
          inert={!open}
        >
          {open ? (
            <AuthForms
              heading={(title, back) => (
                <div className="amh">
                  {back ? (
                    <button
                      className="iconbtn amback"
                      type="button"
                      aria-label={t('back')}
                      onClick={back}
                    >
                      <Icon name="chevl" />
                    </button>
                  ) : null}
                  <h2 id="login-title">{title}</h2>
                  <button
                    className="iconbtn"
                    type="button"
                    aria-label={t('close')}
                    onClick={dismiss}
                  >
                    <Icon name="close" />
                  </button>
                </div>
              )}
              {...(intro === undefined ? {} : { intro })}
              {...(reason?.for === 'popup'
                ? { startWith: { mode: reason.way, email: reason.email } }
                : reason?.for === 'one-tap'
                  ? { startWith: { mode: 'code' as const, email: reason.email } }
                  : {})}
              {...(source === undefined ? {} : { codeSource: source })}
              {...(live ? { signIn, finishCodeSignIn } : {})}
              onSignedIn={() => {
                // Live: the store already holds the signed-in customer.
                if (!live) setCustomer(customer);
                // The buyer stays where they were; a Follow that waited for the sign-in sends
                // them back to its page.
                const back = readFollowIntent()?.path;
                close();
                if (back !== undefined) router.push(back);
              }}
            />
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
