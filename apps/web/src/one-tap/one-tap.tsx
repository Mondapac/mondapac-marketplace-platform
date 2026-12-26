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
import { closesPopup, holdsPopup } from '../shell/open-layers.ts';
import { focusPageTitle } from '../shell/page-title.ts';
import { useStore } from '../shell/store-context.tsx';
import { emailIn } from './credential.ts';
import { cancelGoogle, googleScriptInDocument, loadGoogle } from './google-script.ts';
import { OneTapDialog, type OneTapProblem, type OneTapStep } from './one-tap-dialog.tsx';
import { oneTapPage } from './one-tap-pages.ts';
import { hearOtherTabs, tellOtherTabs } from './other-tabs.ts';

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
  const [welcomed, setWelcomed] = useState<'logged-in' | 'created' | null>(null);
  // Another tab asks now: Google's window comes no more in this document.
  const [elsewhere, setElsewhere] = useState(false);
  const [shown, setShown] = useState(false);
  /** This document took the turn of the visit; it keeps it when something opens before the window. */
  const turn = useRef(false);
  /** The window opened, or the API said no: not again in this document. */
  const done = useRef(false);
  const starting = useRef<ReturnType<typeof startOneTap> | null>(null);

  const guest = customer === null && sessionReady && !sessionUnknown;
  const wanted =
    mark !== null &&
    agreed &&
    !consentPending &&
    !elsewhere &&
    guest &&
    phase.at === 'idle' &&
    !claimed &&
    // As a popup: the mega menu, which opens under a passing mouse, holds it back but never takes it away.
    !(shown ? closesPopup(layers) : holdsPopup(layers)) &&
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
    tellOtherTabs('asking');
    if (!googleScriptInDocument()) return;
    cancelGoogle();
    document.cookie = `${ONE_TAP_STATE_COOKIE}=; Max-Age=0; Path=/; Secure; SameSite=Lax`;
    browser.reload();
  }, [agreed]);

  // Why an answer that is still on its way opens no window any more: the buyer closed ours, or
  // pressed Google's window in another tab, which then has the browser's one ticket.
  const over = useRef<'closed' | 'elsewhere' | null>(null);
  const stepsMayOpen = useRef(true);
  useEffect(() => {
    stepsMayOpen.current = oneTapPage(pathname) && !closesPopup({ ...layers, oneTap: false });
  });

  /** Our window is never put over the cart or another window; our own open step is no other window. */
  const tooLate = useCallback(
    (creating: boolean) => over.current !== null || (!creating && !stepsMayOpen.current),
    [],
  );

  const loggedIn = useCallback(
    async (created: boolean, creating: boolean) => {
      // It was not the sign-up popup's doing.
      clearSignUpMarker();
      if ((await finishCodeSignIn()) === 'ok') {
        setPhase(IDLE);
        setWelcomed(created ? 'created' : 'logged-in');
      } else if (tooLate(creating)) setPhase(IDLE);
      else setPhase({ at: 'problem', why: 'failed' });
    },
    [finishCodeSignIn, tooLate],
  );

  /** Goes on with what the API said to Google's answer, or to "Create account" (`creating`). */
  const goOn = useCallback(
    async (
      result: ApiResult<OneTapAnswer>,
      email: string | null,
      creating: boolean,
    ): Promise<void> => {
      // Always finished, whatever happened here meanwhile. `session.exists`: somebody logged in
      // meanwhile, in another tab.
      if (result.kind === 'ok' && result.value === 'signed-in') return loggedIn(creating, creating);
      if (result.kind === 'invalid' && result.code === 'session.exists')
        return loggedIn(false, creating);
      const again =
        creating && (result.kind === 'failed' || result.kind === 'throttled')
          ? problemOf(result)
          : null;
      // The API still holds a new account that waits for a yes.
      const waits = again !== null || (result.kind === 'ok' && result.value !== 'link');
      if (tooLate(creating)) {
        if (waits && over.current !== 'elsewhere') void dismissOneTap();
        return setPhase(IDLE);
      }
      if (result.kind === 'ok' && result.value === 'link') return setPhase({ at: 'link', email });
      if (waits && email !== null)
        return setPhase({ at: 'confirm', email, busy: false, problem: again });
      // Nobody is asked to make an account for an address we cannot show.
      if (waits) void dismissOneTap();
      setPhase({ at: 'problem', why: result.kind === 'ok' ? 'failed' : problemOf(result) });
    },
    [loggedIn, tooLate],
  );

  const answered = useCallback(
    async (credential: string) => {
      over.current = null;
      tellOtherTabs('pressed');
      setPhase({ at: 'checking' });
      await goOn(await answerOneTap(credential), emailIn(credential), false);
    },
    [goOn],
  );

  const latestAnswered = useRef(answered);
  useEffect(() => {
    latestAnswered.current = answered;
  });

  // Google's window: opened when all is right for it, taken away as soon as something is not.
  useEffect(() => {
    if (!wanted || mark === null || done.current || window.top !== window.self) return;
    let here = true;
    let open = false;
    let until = 0;
    let timer = window.setTimeout(() => void ask(), ONE_TAP_DELAY_MS);
    async function ask() {
      if (pagesOfVisit() < 2 || memberThisVisit() || navigator.onLine === false) return;
      await inFront();
      // An older start that is still on its way would put its cookie over the new one.
      await starting.current;
      if (!here || mark === null) return;
      // Each time anew, also when something opened before the window did: another tab may have logged
      // in, or out, since this page read who is here.
      if ((await readSession()).kind !== 'signed-out' || !here) return;
      if (!turn.current && !takeTurn()) return;
      turn.current = true;
      // Asked before Google is: with the switch off, or consent withdrawn in another tab, the API or
      // the relay says no, and Google's script is never loaded.
      tellOtherTabs('asking');
      const at = Date.now();
      starting.current = startOneTap();
      const begun = await starting.current;
      if (begun.kind !== 'ok') done.current = true;
      if (!here || begun.kind !== 'ok') return;
      const google = await loadGoogle(mark.nonce);
      // A script that did not come does not come later in this document either.
      if (google === null) done.current = true;
      if (!here || google === null) return;
      done.current = true;
      open = true;
      setShown(true);
      google.initialize({
        client_id: mark.clientId,
        nonce: begun.value,
        callback: ({ credential }) => {
          if (!here || typeof credential !== 'string') return;
          void latestAnswered.current(credential);
        },
        auto_select: false,
        cancel_on_tap_outside: false,
        context: 'signin',
      });
      google.prompt();
      until = at + ONE_TAP_OPEN_MS;
      timer = window.setTimeout(cancelGoogle, until - Date.now());
    }
    // A timer stands still while the computer sleeps or the page is kept for Back.
    const tooOld = () => {
      if (open && Date.now() >= until) cancelGoogle();
    };
    document.addEventListener('visibilitychange', tooOld);
    window.addEventListener('pageshow', tooOld);
    return () => {
      here = false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', tooOld);
      window.removeEventListener('pageshow', tooOld);
      if (open) cancelGoogle();
    };
  }, [wanted, mark, pathname]);

  const hears = mark !== null && agreed;
  useEffect(() => {
    if (!hears) return;
    return hearOtherTabs((news) => {
      // One try for the whole browser: this tab had its turn too.
      takeTurn();
      setElsewhere(true);
      if (news !== 'pressed') return;
      over.current = 'elsewhere';
      // No "Not now" to the API: what waits there is the other tab's.
      setPhase((now) => (now.at === 'confirm' ? IDLE : now));
    });
  }, [hears]);

  // Our own step belongs to the page it opened on: Back or Forward is "Not now".
  const notNow = useCallback(() => {
    // While the account is being made, what the answer leaves waiting is dropped when it comes.
    over.current = 'closed';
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
    over.current = null;
    setPhase({ at: 'confirm', email, busy: true, problem: null });
    await goOn(await confirmOneTap(), email, true);
  };

  // Our window is gone. A keyboard that is nowhere now goes on at the page's title, and so does a
  // buyer who has just been logged in.
  const hadWindow = useRef(false);
  useEffect(() => {
    if (stepOpen) hadWindow.current = true;
    if (phase.at !== 'idle' || !hadWindow.current || layers.dialog) return;
    hadWindow.current = false;
    if (welcomed !== null || document.activeElement === document.body) focusPageTitle();
  }, [stepOpen, phase, welcomed, layers.dialog]);
  useEffect(() => {
    if (welcomed === null) return;
    const timer = window.setTimeout(() => setWelcomed(null), SAID_MS);
    return () => window.clearTimeout(timer);
  }, [welcomed]);

  if (first === null) return null;
  const said = phase.at === 'checking' ? t('checking') : welcomed === null ? null : t(welcomed);
  return (
    <>
      {/* Always there, so that what is put in it later is read out. */}
      <div className="ot-live" role="status">
        {said === null ? null : (
          <p className="ot-note">
            <Icon name={phase.at !== 'checking' ? 'check' : 'info'} />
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
