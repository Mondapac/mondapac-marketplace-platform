'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { readPendingCode } from '../account/pending-code.ts';
import {
  SocialSignIn,
  startProviderSignIn,
  useSignInProviders,
} from '../account/social-sign-in.tsx';
import { useEmailCode, type CodeProgress } from '../account/use-email-code.ts';
import { useStore } from '../shell/store-context.tsx';
import { SOCIAL_SIGN_IN_SHOWN } from '../storefront/features.ts';
import type { PopupSignUp } from './popup-answer.ts';
import { SignUpFrame } from './sign-up-frame.tsx';

/**
 * The sign-up popup as a guest uses it (guest sign-up PR 1.3): the same emailed-code sign-in as the
 * log-in dialog, in the popup's window. A password, a forgotten one, or a Market without emailed
 * codes goes on in the log-in dialog, with the address filled in. What is remembered and counted is
 * the caller's (./promo-popup.tsx).
 *
 * `known`: somebody logged in here before, so the title fits a buyer who has an account.
 * `resumed`: the page was reloaded while a code was on its way, and the code step opens at once.
 */
export function SignUpPopup({
  view,
  known,
  resumed,
  onProgress,
  onClose,
  onSignedIn,
  onAway,
}: {
  readonly view: PopupSignUp;
  readonly known: boolean;
  readonly resumed: boolean;
  /** `here`: false when the answer came after this window was gone. */
  readonly onProgress: (done: CodeProgress, here: boolean) => void;
  readonly onClose: () => void;
  readonly onSignedIn: () => void;
  /**
   * The guest goes on somewhere else: in the log-in dialog, or on a provider's page. For the second
   * the popup stays, so its button can say so until the page is gone.
   */
  readonly onAway: (to: 'dialog' | 'provider') => void;
}) {
  const t = useTranslations('popup.sign-up');
  const tauth = useTranslations('account.auth');
  const { finishCodeSignIn, setLoginOpen } = useStore();
  const [pendingCode] = useState(() => (resumed ? readPendingCode() : null));
  const [mailed, setMailed] = useState(pendingCode !== null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const goOn = (way: 'login' | 'forgot', email: string) => {
    // An answer that came after the popup was closed opens nothing.
    if (!here.current) return;
    onAway('dialog');
    setLoginOpen(true, { for: 'popup', way, email });
  };
  const code = useEmailCode({
    form: 'other',
    startWith: pendingCode,
    source: 'popup',
    finishSignIn: finishCodeSignIn,
    onSignedIn,
    onUnavailable: (email) => goOn('login', email),
    onProgress: (done) => {
      if (done === 'requested') setMailed(true);
      onProgress(done, here.current);
    },
  });
  const providers = useSignInProviders(SOCIAL_SIGN_IN_SHOWN);

  // The admin's text, and what a picture says, is written for somebody new, and so is a discount on
  // the first order.
  const words: PopupSignUp = known
    ? {
        ...view,
        headline: t('known-title'),
        body: undefined,
        art: undefined,
        offerText: undefined,
        terms: undefined,
      }
    : view;

  return (
    <SignUpFrame
      view={words}
      step={code.step}
      email={code.email}
      startEmail={code.email}
      mailed={mailed}
      problem={code.problem}
      busy={code.pending}
      resend={{ wait: code.wait, state: code.resent, ready: code.readyNote }}
      {...(providers.length === 0
        ? {}
        : {
            social: (
              <>
                <p className="ac-or">
                  <span>{tauth('code.or')}</span>
                </p>
                <SocialSignIn
                  providers={providers}
                  start={(provider) => {
                    onAway('provider');
                    return startProviderSignIn(provider, 'sign-in', 'popup');
                  }}
                  onSignedIn={onSignedIn}
                  legal={false}
                  separator={false}
                />
              </>
            ),
          })}
      onClose={onClose}
      onEmail={(email) => code.sendCode(email, false)}
      onCode={code.check}
      onEdit={code.clearProblem}
      onChangeEmail={code.changeEmail}
      onResend={() => code.sendCode(code.email, true)}
      onUsePassword={() => goOn('login', code.email)}
      onResetPassword={() => goOn('forgot', code.email)}
      onCreate={({ firstName, marketing }) => code.createAccount(firstName, marketing)}
    />
  );
}
