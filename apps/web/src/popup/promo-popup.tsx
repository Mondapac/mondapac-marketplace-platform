'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent,
  type Ref,
} from 'react';
import { Icon } from '../icons/icon.tsx';
import { useDialog } from '../account/use-dialog.ts';
import { under } from '../shell/breakpoints.ts';
import { closesPopup, holdsPopup } from '../shell/open-layers.ts';
import { useStore } from '../shell/store-context.tsx';
import { PhoneFirstPicture } from '../home/promo-picture.tsx';
import { beenHere } from '../account/been-here.ts';
import { readPendingCode } from '../account/pending-code.ts';
import type { CodeProgress } from '../account/use-email-code.ts';
import { reportPopupEvent } from '../storefront/popup-stats.ts';
import { reportSignUpStep, type SignUpCount } from '../storefront/sign-up-steps.ts';
import { currentArm, joinGroup, type Arm } from './comparison-group.ts';
import type {
  PopupAnswer,
  PopupPoster,
  PopupSignUp,
  PopupView,
  RankedPopup,
} from './popup-answer.ts';
import {
  DEFAULT_REST_DAYS,
  firstAllowed,
  mayShow,
  pruneMemory,
  readMemory,
  recordClicked,
  recordClosed,
  recordRest,
  recordShown,
  renewMemory,
  resting,
  type MemoryStore,
} from './popup-memory.ts';
import { popupPageOf } from './popup-page.ts';
import { clearSignUpMarker, keepSignUpMarker, readSignUpMarker } from './sign-up-marker.ts';
import { SignUpPopup } from './sign-up-popup.tsx';

// The promotion popup (design promo-popup v2, popup-upgrade v3). One popup per visit at most. The
// server answers a few ranked popups for the path and device; this browser takes the first its
// memory allows (not closed, used or seen too often) and none during the rest after any close (a
// Market setting, sent with the answer; another holds popups back while the cart has items). It is
// shown after its trigger (a delay, half the page scrolled, the second page, or
// the mouse leaving the window on a desktop) and only when nothing else asks for the buyer: not
// while the cookie bar, any panel or the assistant is open (../shell/open-layers.ts has the rules). It never shows on cart, checkout, sign-in, account or
// legal pages (those have no page kind). What it has shown and what was closed is remembered in
// this browser only (./popup-memory.ts). A modal is a centred dialog from 700px and a bottom sheet
// on a phone held upright, whose button, "No, thanks" and terms never scroll away; a top bar is a
// region that takes no focus. A linked offer shows its big number and the terms line the API wrote
// from the offer itself, never one without the other. Each showing is counted without anything about
// the buyer (../storefront/popup-stats.ts): shown, then used or closed, whichever comes first. A popup
// that leaves for another panel or page is neither. A picture-only popup (PR 3.7) is one designed
// picture, centred on a phone too: the whole picture is its link, and the terms stay real text under it.
// A sign-up form (guest sign-up PR 1.3, ./sign-up-popup.tsx) is for guests only, from its page of the
// visit on; the visit is kept for it until then. A share of the browsers never sees it, to compare
// with (./comparison-group.ts): for those everything is remembered and counted as if it had been shown
// and closed, so both groups rest alike. "Used" is only a log-in that came of it. A code step that a
// reload interrupted opens again (./sign-up-marker.ts), once more or less for the same showing.

const VISIT_FLAG = 'mp-popup-visit';
const PAGE_COUNT = 'mp-popup-pages';
/** Somebody was logged in during this visit: no sign-up form for the rest of it, also after a log-out. */
const MEMBER_FLAG = 'mp-popup-member';
const SEARCH_ENGINE = /(^|\.)(google|bing|duckduckgo|yahoo|ecosia|baidu|yandex)\./iu;
/** A sheet dragged down by this many pixels closes. */
const DRAG_CLOSE_PX = 80;

const isSignUp = (view: RankedPopup): view is PopupSignUp => 'signUp' in view;

const local = (): MemoryStore | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};
const session = (): Storage | null => {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};

/** Counts this page view in the visit; the first page of a visit is 1. */
function countPage(): number {
  const store = session();
  try {
    const next = Number(store?.getItem(PAGE_COUNT) ?? '0') + 1;
    store?.setItem(PAGE_COUNT, String(next));
    return next;
  } catch {
    return 1;
  }
}

function cameFromSearch(): boolean {
  try {
    return document.referrer !== '' && SEARCH_ENGINE.test(new URL(document.referrer).hostname);
  } catch {
    return false;
  }
}

export function PromoPopup({ consentPending }: { readonly consentPending: boolean }) {
  const t = useTranslations('popup.sign-up');
  const pathname = usePathname();
  const { layers, cart, cartReady, customer, sessionReady, sessionUnknown } = useStore();
  const [ranked, setRanked] = useState<readonly RankedPopup[] | null>(null);
  const [view, setView] = useState<RankedPopup | null>(null);
  const [rules, setRules] = useState({ restDays: DEFAULT_REST_DAYS, holdWithCart: false });
  const [open, setOpen] = useState(false);
  const [pages, setPages] = useState(1);
  // Whether this showing was already counted as used or closed.
  const answered = useRef(false);
  // One popup per page: what was shown here is not followed by the next in rank.
  const shownHere = useRef(false);
  // The sign-up form: its comparison group, what of it was counted, and whether a reload brought it back.
  const arm = useRef<Arm | null>(null);
  const counted = useRef(new Set<SignUpCount>());
  const [resumed, setResumed] = useState(false);
  const [known, setKnown] = useState(false);
  const [welcomed, setWelcomed] = useState(false);

  // Who is here: null while the session is still being read, or when nobody could say.
  const guest = customer !== null ? false : sessionReady && !sessionUnknown ? true : null;
  const modal = view?.format === 'modal';
  // Two questions, answered per layer in open-layers.ts: must a closed popup wait, and must an open
  // one leave. The cookie bar only holds back.
  // Where the Market says so, a cart with items holds back too, and so does one not read yet.
  const cartHolds = rules.holdWithCart && (!cartReady || Object.keys(cart).length > 0);
  const held = (consentPending && pathname !== '/cookies') || cartHolds || holdsPopup(layers);
  // An open modal popup is itself the page's dialog, so it must not count that one; a top bar is not.
  const taken = closesPopup({ ...layers, dialog: layers.dialog && !(open && modal) });

  // Each page of the visit: count it, forget the last popup and ask for this page's.
  const lastPath = useRef<string | null>(null);
  useEffect(() => {
    // Another page of the visit, not a reload: a form left behind there does not come back.
    if (lastPath.current !== null && lastPath.current !== pathname) {
      if (readSignUpMarker()?.way === 'code') clearSignUpMarker();
    }
    lastPath.current = pathname;
    shownHere.current = false;
    setOpen(false);
    setWelcomed(false);
    setView(null);
    setRanked(null);
    setPages(countPage());
    pruneMemory(local(), Date.now());
    // Read on every page, so that neither is kept past its time where no form asks for it.
    currentArm();
    beenHere();
    // Inside a frame the page is a preview in the admin panel: no live popup, so none is counted.
    if (popupPageOf(pathname) === null || window.top !== window.self) return;
    const controller = new AbortController();
    const device = window.matchMedia(under('tablet')).matches ? 'mobile' : 'desktop';
    void (async () => {
      try {
        const response = await fetch(
          `/api/popup?path=${encodeURIComponent(pathname)}&device=${device}`,
          { signal: controller.signal, headers: { accept: 'application/json' } },
        );
        if (!response.ok) return;
        const body = (await response.json()) as Partial<PopupAnswer>;
        const restDays = body.globalRestDays ?? DEFAULT_REST_DAYS;
        const popups = body.popups ?? [];
        for (const popup of popups) {
          if (isSignUp(popup)) renewMemory(local(), popup.id, Date.now());
        }
        setRules({ restDays, holdWithCart: body.holdWithCart === true });
        setRanked(popups);
      } catch {
        // A promotion never breaks a page: no answer, no popup.
      }
    })();
    return () => controller.abort();
  }, [pathname]);

  /** Counts a step of the sign-up form once for its showing. */
  const count = useCallback((popup: PopupSignUp, step: SignUpCount) => {
    if (counted.current.has(step)) return;
    counted.current.add(step);
    reportSignUpStep(popup, arm.current, step);
  }, []);

  // Which of the ranked popups this browser may see, once it is known who is here.
  useEffect(() => {
    if (ranked === null || shownHere.current) return;
    const marker = readSignUpMarker();
    if (marker?.way === 'code') {
      if (guest === null && ranked.some(isSignUp)) return;
      const again = ranked.find(
        (popup) => popup.id === marker.id && popup.versionNo === marker.versionNo,
      );
      if (guest && again !== undefined && isSignUp(again) && readPendingCode() !== null) {
        arm.current = marker.arm;
        counted.current = new Set<SignUpCount>(['reached', 'shown', 'code-requested']);
        setKnown(beenHere());
        setResumed(true);
        setView(again);
        return;
      }
      clearSignUpMarker();
    }
    const offered =
      guest && session()?.getItem(MEMBER_FLAG) === '1'
        ? ranked.filter((popup) => !isSignUp(popup))
        : ranked;
    const next = firstAllowed<RankedPopup>(offered, local(), Date.now(), rules.restDays, {
      guest,
      pages,
    });
    setResumed(false);
    setView(next);
    if (next === null || !isSignUp(next)) return;
    // Somebody who logged in here before is no fair part of the comparison, and is not counted.
    const before = beenHere();
    const group = before ? null : joinGroup(next.holdoutPercent);
    setKnown(before);
    arm.current = group?.arm ?? null;
    counted.current = new Set();
    if (group?.isNew) count(next, 'reached');
  }, [ranked, guest, pages, rules.restDays, count]);

  // Went on from the form with a password or a provider, and is logged in now: it did its work.
  const loggedIn = guest === false;
  useEffect(() => {
    if (!loggedIn) return;
    try {
      session()?.setItem(MEMBER_FLAG, '1');
    } catch {
      // Without session storage the visit has no memory.
    }
    const marker = readSignUpMarker();
    if (marker?.way === 'away') {
      recordClicked(local(), marker.id, Date.now());
      reportPopupEvent(marker, 'used');
    }
    clearSignUpMarker();
  }, [loggedIn]);

  /** Whether the visit and this browser's memory still leave room for `popup`. */
  const roomFor = useCallback(
    (popup: RankedPopup) => {
      const now = Date.now();
      return (
        session()?.getItem(VISIT_FLAG) !== '1' &&
        !resting(local(), now, rules.restDays) &&
        mayShow(readMemory(local(), popup.id, now), popup, now)
      );
    },
    [rules.restDays],
  );

  const show = useCallback(() => {
    if (view === null) return;
    if (resumed) {
      // The same showing goes on: nothing is remembered or counted again.
      answered.current = false;
      shownHere.current = true;
      setOpen(true);
      return;
    }
    if (!roomFor(view)) return;
    const now = Date.now();
    try {
      session()?.setItem(VISIT_FLAG, '1');
    } catch {
      // Without session storage the visit cap cannot be kept; one popup per page still holds.
    }
    recordShown(local(), view.id, now);
    shownHere.current = true;
    if (isSignUp(view)) {
      count(view, 'shown');
      if (arm.current === 'B') {
        // Not shown, and as if closed at once: this browser then rests as one that saw it.
        recordClosed(local(), view.id, now);
        recordRest(local(), now);
        count(view, 'closed');
        setView(null);
        return;
      }
    }
    answered.current = false;
    reportPopupEvent(view, 'shown');
    setOpen(true);
  }, [view, resumed, roomFor, count]);

  // The trigger of the popup, armed only while nothing else has the buyer's attention.
  useEffect(() => {
    if (view === null || open || held || shownHere.current) return;
    if (resumed) {
      const timer = window.setTimeout(show, 0);
      return () => window.clearTimeout(timer);
    }
    if (!roomFor(view)) return;
    const phone = window.matchMedia(under('tablet')).matches;
    // A visitor from a search engine on a phone never gets a popup on the first page.
    if (phone && pages === 1 && cameFromSearch()) return;
    if (view.trigger === 'delay' || view.trigger === 'page-number') {
      const timer = window.setTimeout(show, view.delaySeconds * 1000);
      return () => window.clearTimeout(timer);
    }
    if (view.trigger === 'second-page') {
      if (pages < 2) return;
      const timer = window.setTimeout(show, 800);
      return () => window.clearTimeout(timer);
    }
    if (view.trigger === 'scroll') {
      const onScroll = () => {
        const room = document.documentElement.scrollHeight - window.innerHeight;
        if (room > 0 && window.scrollY / room >= 0.5) show();
      };
      window.addEventListener('scroll', onScroll, { passive: true });
      return () => window.removeEventListener('scroll', onScroll);
    }
    // Exit intent: the mouse leaves through the top of the window. Desktop only.
    if (phone) return;
    const onLeave = (event: MouseEvent) => {
      if (event.clientY <= 0 && event.relatedTarget === null) show();
    };
    document.addEventListener('mouseout', onLeave);
    return () => document.removeEventListener('mouseout', onLeave);
  }, [view, open, held, pages, show, resumed, roomFor]);

  // Another panel opening takes the buyer's attention: the popup leaves without counting as a close.
  useEffect(() => {
    if (open && taken) setOpen(false);
  }, [open, taken]);

  const answer = useCallback((popup: RankedPopup, type: 'used' | 'closed') => {
    if (answered.current) return;
    answered.current = true;
    reportPopupEvent(popup, type);
  }, []);

  // A close by the buyer rests this popup by its own rule and every popup for the global rest.
  const close = useCallback(() => {
    if (view !== null) {
      const now = Date.now();
      recordClosed(local(), view.id, now);
      recordRest(local(), now);
      answer(view, 'closed');
      if (isSignUp(view)) {
        count(view, 'closed');
        clearSignUpMarker();
      }
    }
    setOpen(false);
  }, [view, answer, count]);

  // The window is gone and somebody is logged in: the page's own title is where they are now. The
  // page can take the keyboard only once it is no longer behind a dialog.
  const placed = useRef(false);
  useEffect(() => {
    if (!welcomed) {
      placed.current = false;
      return;
    }
    if (placed.current || layers.dialog) return;
    placed.current = true;
    const title =
      document.querySelector<HTMLElement>('#main h1') ??
      document.querySelector<HTMLElement>('#main');
    if (title === null) return;
    if (!title.hasAttribute('tabindex')) title.tabIndex = -1;
    title.focus({ preventScroll: true });
  }, [welcomed, layers.dialog]);
  // Always there with a sign-up form around, so that what is put in it later is read out.
  const said = ranked?.some(isSignUp) ? (
    <p className="sr-only" role="status">
      {welcomed ? t('logged-in') : null}
    </p>
  ) : null;

  if (view === null || !open) return said;

  if (isSignUp(view)) {
    const onProgress = (done: CodeProgress, here: boolean) => {
      if (done === 'requested') {
        count(view, 'code-requested');
        // An answer that came after the popup was closed, or on another page, is not taken up again.
        if (here) keepSignUpMarker(view, arm.current, 'code');
      } else {
        count(view, done === 'confirmed' ? 'code-confirmed' : 'account-created');
        clearSignUpMarker();
      }
    };
    return (
      <>
        {said}
        <SignUpPopup
          view={view}
          known={known}
          resumed={resumed}
          onProgress={onProgress}
          onClose={close}
          onSignedIn={() => {
            recordClicked(local(), view.id, Date.now());
            answer(view, 'used');
            clearSignUpMarker();
            setOpen(false);
            setWelcomed(true);
          }}
          onAway={(to) => {
            // Not counted as a close; it rests all the same, should they come back a guest.
            const now = Date.now();
            recordClosed(local(), view.id, now);
            recordRest(local(), now);
            keepSignUpMarker(view, arm.current, 'away');
            if (to === 'dialog') setOpen(false);
          }}
        />
      </>
    );
  }

  const used = () => {
    recordClicked(local(), view.id, Date.now());
    answer(view, 'used');
    setOpen(false);
  };

  // The middle button opens the path in a new tab: used, and the popup stays until it is closed.
  const usedInNewTab = (event: ReactMouseEvent) => {
    if (event.button !== 1) return;
    recordClicked(local(), view.id, Date.now());
    answer(view, 'used');
  };

  return <PopupFrame view={view} onClose={close} onUse={used} onUseInNewTab={usedInNewTab} />;
}

/**
 * The popup as it looks and behaves while open, and nothing of when it opens, what is remembered or
 * counted: {@link PromoPopup} decides those for buyers, and the admin's preview shows this alone
 * (./popup-preview-stage.tsx).
 */
export function PopupFrame({
  view,
  onClose: close,
  onUse,
  onUseInNewTab,
}: {
  readonly view: PopupView;
  readonly onClose: () => void;
  readonly onUse: (event: ReactMouseEvent) => void;
  /** Any other mouse button on the button's link; the middle one opens a new tab. */
  readonly onUseInNewTab: (event: ReactMouseEvent) => void;
}) {
  const t = useTranslations('popup');
  const { setDialogOpen } = useStore();
  const panel = useRef<HTMLDivElement | null>(null);
  const bar = useRef<HTMLElement | null>(null);
  const drag = useRef<number | null>(null);
  const [dragged, setDragged] = useState(0);
  const modal = view.format === 'modal';

  // While a modal is open the page behind is inert and does not scroll, and the assistant bubble hides.
  useEffect(() => {
    document.documentElement.dataset.popup = 'open';
    if (modal) setDialogOpen(true);
    return () => {
      delete document.documentElement.dataset.popup;
      if (modal) setDialogOpen(false);
    };
  }, [modal, setDialogOpen]);

  // A top bar sits above the header and pushes the page down by its height (it scrolls away with
  // the page); the height is measured, as its text may wrap to two lines on a phone.
  useEffect(() => {
    const element = bar.current;
    if (modal || element === null) return;
    const root = document.documentElement;
    const measure = () => root.style.setProperty('--pu-bar-h', `${element.offsetHeight}px`);
    measure();
    root.dataset.popupBar = 'open';
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      delete root.dataset.popupBar;
      root.style.removeProperty('--pu-bar-h');
    };
  }, [modal]);

  // A picture has no title to start at, so its close button is first and Tab goes on to the link.
  useDialog(modal, close, panel, (root) =>
    root.querySelector(view.design === undefined ? 'h2' : '.pu-x'),
  );

  if (view.design !== undefined) {
    return (
      <PosterDialog
        view={view}
        panel={panel}
        onClose={close}
        onUse={onUse}
        onUseInNewTab={onUseInNewTab}
      />
    );
  }

  const offer =
    view.offerText === undefined || view.terms === undefined
      ? null
      : { text: view.offerText, terms: view.terms };
  const picture =
    view.image === undefined ? null : (
      // The picture is the popup's own library image on our media origin, already checked.
      // A phone (where the popup is a sheet) gets the phone picture when the popup has one.
      <PhoneFirstPicture
        picture={view.image}
        className="pu-img"
        {...(view.image.decorative ? { role: 'presentation' } : {})}
      />
    );
  const headline = (
    <h2 id="pu-title" tabIndex={-1}>
      <bdi>{view.headline}</bdi>
    </h2>
  );
  const offerBadge =
    offer === null ? null : (
      <p className="pu-offer" id="pu-offer">
        <bdi>{offer.text}</bdi>
      </p>
    );
  const cta = (
    <Link className="btn" href={view.href} onClick={onUse} onAuxClick={onUseInNewTab}>
      {view.ctaLabel}
    </Link>
  );

  if (!modal) {
    return (
      <section
        className="pu-bar"
        data-align={view.alignment ?? 'center'}
        aria-label={t('region')}
        ref={bar}
      >
        <div className="pu-line">
          {offerBadge}
          {headline}
        </div>
        <div className="pu-line">
          {offer === null ? null : <BarTerms terms={offer.terms} />}
          {cta}
        </div>
        <button className="iconbtn pu-x" type="button" aria-label={t('close')} onClick={close}>
          <Icon name="close" />
        </button>
      </section>
    );
  }

  // What a screen reader reads after the title: the text, the offer and its terms.
  const described = [
    view.body === undefined ? null : 'pu-body',
    offer === null ? null : 'pu-offer pu-terms',
  ]
    .filter((id) => id !== null)
    .join(' ');

  const onDown = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType === 'mouse') return;
    // Capture keeps the gesture with the handle (the handle has `touch-action: none`, so the
    // browser does not take the drag for a scroll and cancel it).
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = event.clientY;
  };
  const onMove = (event: PointerEvent<HTMLElement>) => {
    if (drag.current === null) return;
    setDragged(Math.max(0, event.clientY - drag.current));
  };
  const onUp = () => {
    const far = dragged >= DRAG_CLOSE_PX;
    drag.current = null;
    setDragged(0);
    if (far) close();
  };

  return (
    <div className="pu-scrim" onClick={close}>
      <div
        className="pu-dialog"
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pu-title"
        {...(described === '' ? {} : { 'aria-describedby': described })}
        onClick={(event) => event.stopPropagation()}
        style={dragged > 0 ? { transform: `translateY(${dragged}px)` } : undefined}
      >
        <span
          className="pu-handle"
          aria-hidden="true"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        />
        <button className="iconbtn pu-x" type="button" aria-label={t('close')} onClick={close}>
          <Icon name="close" />
        </button>
        {/* Only this part scrolls: the button, "No, thanks" and the terms stay in sight below it. */}
        <div className="pu-scroll">
          {picture}
          <div className="pu-text">
            {view.eyebrow === undefined ? null : (
              <p className="pu-eyebrow">
                <bdi>{view.eyebrow}</bdi>
              </p>
            )}
            {headline}
            {view.body === undefined ? null : (
              <p className="pu-body" id="pu-body">
                <bdi>{view.body}</bdi>
              </p>
            )}
            {offerBadge}
          </div>
        </div>
        <div className="pu-foot">
          <div className="pu-actions">
            {cta}
            <button className="pu-no" type="button" onClick={close}>
              {view.dismissLabel ?? t('no-thanks')}
            </button>
          </div>
          {offer === null ? null : (
            <p className="pu-terms" id="pu-terms">
              <bdi>{offer.terms}</bdi>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * A picture-only popup: the designed picture, as wide as the screen and its own shape allow, and
 * under it "Not now" and the terms of the offer only when it has them. Its words are the name of
 * the dialog and the picture's description.
 */
function PosterDialog({
  view,
  panel,
  onClose: close,
  onUse,
  onUseInNewTab,
}: {
  readonly view: PopupPoster;
  readonly panel: Ref<HTMLDivElement>;
  readonly onClose: () => void;
  readonly onUse: (event: ReactMouseEvent) => void;
  readonly onUseInNewTab: (event: ReactMouseEvent) => void;
}) {
  const t = useTranslations('popup');
  const { design, href, dismissLabel, terms } = view;
  const picture = <PhoneFirstPicture picture={design} className="pu-poster-img" />;
  const ratio = { '--pu-ratio': design.ratio.toFixed(4) } as CSSProperties;
  return (
    <div className="pu-scrim pu-centred" onClick={close}>
      <div
        className="pu-dialog pu-poster"
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={design.alt}
        {...(terms === undefined ? {} : { 'aria-describedby': 'pu-terms' })}
        data-phone={design.phone === undefined ? undefined : 'own'}
        data-foot={dismissLabel === undefined && terms === undefined ? undefined : 'yes'}
        style={ratio}
        onClick={(event) => event.stopPropagation()}
      >
        <button className="iconbtn pu-x" type="button" aria-label={t('close')} onClick={close}>
          <Icon name="close" />
        </button>
        <div className="pu-poster-scroll">
          {href === undefined ? (
            picture
          ) : (
            <Link className="pu-poster-link" href={href} onClick={onUse} onAuxClick={onUseInNewTab}>
              {picture}
            </Link>
          )}
          {dismissLabel === undefined ? null : (
            <button className="pu-no" type="button" onClick={close}>
              {dismissLabel}
            </button>
          )}
          {terms === undefined ? null : (
            <p className="pu-terms" id="pu-terms">
              <bdi>{terms}</bdi>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The terms line of a top bar: at most two lines. When the terms need more, a "Details" button opens
 * a small panel under the bar with the whole line; the terms are never cut away (design 7, sample 16).
 */
function BarTerms({ terms }: { readonly terms: string }) {
  const t = useTranslations('popup');
  const line = useRef<HTMLParagraphElement | null>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const element = line.current;
    if (element === null) return;
    const measure = () => setLong(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => observer?.disconnect();
  }, [terms]);

  // Esc or a press outside the panel and its button closes the whole terms again.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const onPress = (event: globalThis.PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || target.closest('.pu-terms-full, .pu-details') === null) {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPress);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPress);
    };
  }, [open]);

  return (
    <>
      <p className="pu-terms" ref={line}>
        <bdi>{terms}</bdi>
      </p>
      {long ? (
        <button
          className="pu-details"
          type="button"
          aria-expanded={open}
          aria-controls="pu-terms-full"
          onClick={() => setOpen((was) => !was)}
        >
          {t('details')}
        </button>
      ) : null}
      {long && open ? (
        <div className="pu-terms-full" id="pu-terms-full" role="note" aria-label={t('terms')}>
          <p>
            <bdi>{terms}</bdi>
          </p>
        </div>
      ) : null}
    </>
  );
}
