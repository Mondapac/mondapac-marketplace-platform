'use client';

import { useTranslations } from 'next-intl';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  answerOneTap,
  confirmOneTap,
  dismissOneTap,
  readSession,
  startOneTap,
  type ApiResult,
  type OneTapAnswer,
} from '../account/customer-api.ts';
import { keepPendingLink } from '../account/social-outcome.tsx';
import { browser } from '../account/social-sign-in.tsx';
import { ONE_TAP_STATE_COOKIE } from '../consent/consent.ts';
import { Icon } from '../icons/icon.tsx';
import { usePageClaimed } from '../popup/page-claim.ts';
import { clearSignUpMarker } from '../popup/sign-up-marker.ts';
import { memberThisVisit, pagesOfVisit, visitStore } from '../popup/visit.ts';
import { holdsPopup } from '../shell/open-layers.ts';
import { focusPageTitle } from '../shell/page-title.ts';
import { useStore } from '../shell/store-context.tsx';
import { emailIn } from './credential.ts';
import { cancelGoogle, googleScriptInDocument, loadGoogle } from './google-script.ts';
import { OneTapDialog, type OneTapProblem, type OneTapStep } from './one-tap-dialog.tsx';
import { oneTapPage } from './one-tap-pages.ts';

// Google One Tap (guest sign-up PR 4.1c): Google's own window offers a guest who is logged in to
// Google to log in here. One press logs in a buyer whose account has that Google account; for
// somebody new our own step comes first, and no account exists before its "Create account".
//
// Google learns of the visit when its script loads, so nothing of Google is loaded before the buyer
// agreed to it, and not before the moment the window may open: a guest, on the second page of the
// visit or later, once a visit, on a shop page, with nothing else open. A popup of the page always
// wins (../popup/page-claim.ts). The rules are the same in both groups of the sign-up comparison.
//
// `mark` is the document's: the proxy wrote it together with the page's policy, which a later render
// cannot change, so the first one counts. When the switch goes off, an open page stops asking.

export interface OneTapMark {
  readonly clientId: string;
  readonly nonce: string | null;
}

const VISIT_FLAG = 'mp-one-tap-visit';
/** The page settles first; a popup or a panel that opens meanwhile keeps Google's window away. */
export const ONE_TAP_DELAY_MS = 1000;
/** The API takes Google's answer for ten minutes after the start; the window goes a little before. */
export const ONE_TAP_OPEN_MS = 9 * 60 * 1000;
/** How long "You're logged in." stays. */
const SAID_MS = 6000;

type Phase = { readonly at: 'idle' } | { readonly at: 'checking' } | OneTapStep;
const IDLE: Phase = { at: 'idle' };

/** Takes the once-a-visit turn; false when it was taken, or cannot be remembered. */
function takeTurn(): boolean {
  try {
    const store = visitStore();
    if (store === null || store.getItem(VISIT_FLAG) !== null) return false;
    store.setItem(VISIT_FLAG, '1');
    return true;
  } catch {
    return false;
  }
}

/** Resolves when the tab is in front; Google's window is never opened behind the buyer's back. */
const inFront = (): Promise<void> =>
  new Promise((resolve) => {
    if (document.visibilityState !== 'hidden') return resolve();
    const seen = () => {
      if (document.visibilityState === 'hidden') return;
      document.removeEventListener('visibilitychange', seen);
      resolve();
    };
    document.addEventListener('visibilitychange', seen);
  });

export function OneTap({
  mark: markNow,
  agreed,
  consentPending,
}: {
  readonly mark: OneTapMark | null;
  /** The buyer agreed to quick sign-in with Google. */
  readonly agreed: boolean;
  /** The cookie bar is asking. */
  readonly consentPending: boolean;
}) {
  const t = useTranslations('account.auth.one-tap');
  const pathname = usePathname();
  const {
    layers,
    customer,
    sessionReady,
    sessionUnknown,
    finishCodeSignIn,
    setLoginOpen,
    setOneTapOpen,
  } = useStore();
  const claimed = usePageClaimed();
  const [first] = useState(markNow);
  const mark = markNow === null ? null : first;
  const [phase, setPhase] = useState<Phase>(IDLE);
  const [welcomed, setWelcomed] = useState(false);
  // What the API gave for this document's one try, kept when something opened before the window did.
  const started = useRef<{ readonly nonce: string; readonly at: number } | null>(null);
  const prompted = useRef(false);

  const guest = customer === null && sessionReady && !sessionUnknown;
  const wanted =
    mark !== null &&
    agreed &&
    !consentPending &&
    guest &&
    phase.at === 'idle' &&
    !claimed &&
    !holdsPopup(layers) &&
    oneTapPage(pathname);

  const busyHere = phase.at !== 'idle';
  useEffect(() => {
    if (!busyHere) return;
    setOneTapOpen(true);
    return () => setOneTapOpen(false);
  }, [busyHere, setOneTapOpen]);

  // Consent withdrawn: a script that ran cannot be taken out again, so the page loads anew.
  const wasAgreed = useRef(false);
  useEffect(() => {
    if (agreed) {
      wasAgreed.current = true;
      return;
    }
    if (!wasAgreed.current) return;
    wasAgreed.current = false;
    if (!googleScriptInDocument()) return;
    cancelGoogle();
    document.cookie = `${ONE_TAP_STATE_COOKIE}=; Max-Age=0; Path=/; Secure; SameSite=Lax`;
    browser.reload();
  }, [agreed]);

  const loggedIn = useCallback(async () => {
    // It was not the sign-up popup's doing.
    clearSignUpMarker();
    if ((await finishCodeSignIn()) === 'ok') {
      setPhase(IDLE);
      setWelcomed(true);
    } else setPhase({ at: 'problem', why: 'failed' });
  }, [finishCodeSignIn]);

  /** Goes on with what the API said to Google's answer or to "Create account". */
  const goOn = useCallback(
    async (result: ApiResult<OneTapAnswer>, email: string | null): Promise<void> => {
      if (result.kind === 'ok') {
        if (result.value === 'signed-in') return loggedIn();
        if (result.value === 'link') return setPhase({ at: 'link', email });
        if (email !== null) return setPhase({ at: 'confirm', email, busy: false, problem: null });
        // Nobody is asked to make an account for an address we cannot show.
        void dismissOneTap();
        return setPhase({ at: 'problem', why: 'failed' });
      }
      // Somebody logged in meanwhile, in another tab.
      if (result.kind === 'invalid' && result.code === 'session.exists') return loggedIn();
      setPhase({ at: 'problem', why: problemOf(result) });
    },
    [loggedIn],
  );

  const answered = useCallback(
    async (credential: string) => {
      setPhase({ at: 'checking' });
      await goOn(await answerOneTap(credential), emailIn(credential));
    },
    [goOn],
  );

  const latestAnswered = useRef(answered);
  useEffect(() => {
    latestAnswered.current = answered;
  });

  // Google's window: opened when all is right for it, taken away as soon as something is not.
  useEffect(() => {
    if (!wanted || mark === null || prompted.current || window.top !== window.self) return;
    let here = true;
    let open = false;
    let timer = window.setTimeout(() => void ask(), ONE_TAP_DELAY_MS);
    async function ask() {
      if (pagesOfVisit() < 2 || memberThisVisit() || navigator.onLine === false) return;
      await inFront();
      if (!here || mark === null) return;
      if (started.current === null) {
        // Another tab may have logged in, or out, since this page read who is here.
        if ((await readSession()).kind !== 'signed-out' || !here || !takeTurn()) return;
        // Asked before Google is: with the switch off, or consent withdrawn in another tab, the API
        // or the relay says no, and Google's script is never loaded.
        const at = Date.now();
        const begun = await startOneTap();
        if (begun.kind !== 'ok') return;
        started.current = { nonce: begun.value, at };
        if (!here) return;
      }
      const { nonce, at } = started.current;
      const left = at + ONE_TAP_OPEN_MS - Date.now();
      if (left <= 0) return;
      const google = await loadGoogle(mark.nonce);
      if (!here || google === null) return;
      prompted.current = true;
      open = true;
      google.initialize({
        client_id: mark.clientId,
        nonce,
        callback: ({ credential }) => {
          if (!here || typeof credential !== 'string') return;
          void latestAnswered.current(credential);
        },
        auto_select: false,
        cancel_on_tap_outside: false,
        context: 'signin',
      });
      google.prompt();
      timer = window.setTimeout(cancelGoogle, left);
    }
    return () => {
      here = false;
      window.clearTimeout(timer);
      if (open) cancelGoogle();
    };
  }, [wanted, mark, pathname]);

  // Our own step belongs to the page it opened on: Back or Forward is "Not now".
  const notNow = useCallback(() => {
    if (phase.at === 'confirm' && !phase.busy) void dismissOneTap();
    setPhase(IDLE);
  }, [phase]);
  const latestNotNow = useRef(notNow);
  useEffect(() => {
    latestNotNow.current = notNow;
  });
  const stepOpen = phase.at !== 'idle' && phase.at !== 'checking';
  const page = useRef(pathname);
  useEffect(() => {
    if (page.current === pathname) return;
    page.current = pathname;
    if (stepOpen) latestNotNow.current();
  }, [pathname, stepOpen]);

  const create = async (email: string) => {
    setPhase({ at: 'confirm', email, busy: true, problem: null });
    const result = await confirmOneTap();
    const again =
      result.kind === 'failed' || result.kind === 'throttled' ? problemOf(result) : null;
    if (again !== null) {
      // What waits is still there: the buyer may press again, unless they closed the window.
      setPhase((now) =>
        now.at === 'confirm' ? { at: 'confirm', email, busy: false, problem: again } : now,
      );
      return;
    }
    await goOn(result, email);
  };

  // The window is gone and somebody is logged in: the page's title is where they are now.
  const hadWindow = useRef(false);
  useEffect(() => {
    if (stepOpen) hadWindow.current = true;
    else if (phase.at === 'idle' && !welcomed) hadWindow.current = false;
  }, [stepOpen, phase, welcomed]);
  useEffect(() => {
    if (!welcomed) return;
    if (hadWindow.current && !layers.dialog) {
      hadWindow.current = false;
      focusPageTitle();
    }
    const timer = window.setTimeout(() => setWelcomed(false), SAID_MS);
    return () => window.clearTimeout(timer);
  }, [welcomed, layers.dialog]);

  if (first === null) return null;
  const said = phase.at === 'checking' ? t('checking') : welcomed ? t('logged-in') : null;
  return (
    <>
      {/* Always there, so that what is put in it later is read out. */}
      <div className="ot-live" role="status">
        {said === null ? null : (
          <p className="ot-note">
            <Icon name={welcomed ? 'check' : 'info'} />
            <span>{said}</span>
          </p>
        )}
      </div>
      {phase.at === 'idle' || phase.at === 'checking' ? null : (
        <OneTapDialog
          step={phase}
          onClose={notNow}
          onCreate={() => {
            if (phase.at === 'confirm' && !phase.busy) void create(phase.email);
          }}
          onLogIn={() => {
            const email = phase.at === 'link' ? phase.email : null;
            if (phase.at === 'link') keepPendingLink('google');
            setPhase(IDLE);
            setLoginOpen(true, { for: 'one-tap', email: email ?? '' });
          }}
        />
      )}
    </>
  );
}

/** Why it did not work, in one of the reasons the window has words for. */
function problemOf(result: Exclude<ApiResult<unknown>, { kind: 'ok' }>): OneTapProblem {
  if (result.kind === 'throttled') return 'throttled';
  if (result.kind !== 'invalid') return 'failed';
  switch (result.code) {
    case 'one-tap.expired':
      return 'expired';
    case 'account.disabled':
      return 'account-disabled';
    case 'sign-in-provider.not-configured':
    case 'one-tap.not-allowed':
      return 'not-configured';
    default:
      return 'failed';
  }
}
