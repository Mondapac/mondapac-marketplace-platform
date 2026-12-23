'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { Icon } from '../icons/icon.tsx';
import { useDialog } from '../account/use-dialog.ts';
import { under } from '../shell/breakpoints.ts';
import { useStore } from '../shell/store-context.tsx';
import { Picture } from '../storefront/picture.tsx';
import type { PopupView } from './popup-answer.ts';
import {
  mayShow,
  pruneMemory,
  readMemory,
  recordClicked,
  recordClosed,
  recordShown,
  type MemoryStore,
} from './popup-memory.ts';
import { popupPageOf } from './popup-page.ts';

// The promotion popup (design promo-popup v2). One popup per visit at most, asked of the server by
// path and device, shown after its trigger (a delay, half the page scrolled, the second page, or
// the mouse leaving the window on a desktop) and only when nothing else asks for the buyer: not
// while the cookie bar or any panel is open. It never shows on cart, checkout, sign-in, account or
// legal pages (those have no page kind). What it has shown and what was closed is remembered in
// this browser only (./popup-memory.ts). A modal is a centred dialog from 700px and a bottom sheet
// on a phone held upright; a top bar is a region that takes no focus.

const VISIT_FLAG = 'mp-popup-visit';
const PAGE_COUNT = 'mp-popup-pages';
const SEARCH_ENGINE = /(^|\.)(google|bing|duckduckgo|yahoo|ecosia|baidu|yandex)\./iu;
/** A sheet dragged down by this many pixels closes. */
const DRAG_CLOSE_PX = 80;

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
  const t = useTranslations('popup');
  const pathname = usePathname();
  const {
    browseOpen,
    megaOpen,
    megaDrawerOpen,
    searchOpen,
    filtersOpen,
    cartOpen,
    loginOpen,
    accountOpen,
    deliverOpen,
    dialogOpen,
    setDialogOpen,
  } = useStore();
  const [view, setView] = useState<PopupView | null>(null);
  const [open, setOpen] = useState(false);
  const [pages, setPages] = useState(1);
  const panel = useRef<HTMLDivElement | null>(null);
  const bar = useRef<HTMLElement | null>(null);
  const drag = useRef<number | null>(null);
  const [dragged, setDragged] = useState(0);

  const modal = view?.format === 'modal';
  const blocked =
    (consentPending && pathname !== '/cookies') ||
    megaDrawerOpen ||
    browseOpen ||
    searchOpen ||
    filtersOpen ||
    cartOpen ||
    loginOpen ||
    accountOpen ||
    deliverOpen ||
    (dialogOpen && !open);
  // An open mega menu panel holds a popup back, but never takes away one that already shows.
  const reading = megaOpen !== null;

  // Each page of the visit: count it, forget the last popup and ask for this page's.
  useEffect(() => {
    setOpen(false);
    setView(null);
    setPages(countPage());
    pruneMemory(local(), Date.now());
    if (popupPageOf(pathname) === null) return;
    const controller = new AbortController();
    const device = window.matchMedia(under('tablet')).matches ? 'mobile' : 'desktop';
    void (async () => {
      try {
        const response = await fetch(
          `/api/popup?path=${encodeURIComponent(pathname)}&device=${device}`,
          { signal: controller.signal, headers: { accept: 'application/json' } },
        );
        if (!response.ok) return;
        const body = (await response.json()) as { popup?: PopupView | null };
        setView(body.popup ?? null);
      } catch {
        // A promotion never breaks a page: no answer, no popup.
      }
    })();
    return () => controller.abort();
  }, [pathname]);

  const show = useCallback(() => {
    if (view === null) return;
    const now = Date.now();
    if (session()?.getItem(VISIT_FLAG) === '1') return;
    if (!mayShow(readMemory(local(), view.id, now), view, now)) return;
    try {
      session()?.setItem(VISIT_FLAG, '1');
    } catch {
      // Without session storage the visit cap cannot be kept; one popup per page still holds.
    }
    recordShown(local(), view.id, now);
    setOpen(true);
  }, [view]);

  // The trigger of the popup, armed only while nothing else has the buyer's attention.
  useEffect(() => {
    if (view === null || open || blocked || reading) return;
    if (session()?.getItem(VISIT_FLAG) === '1') return;
    if (!mayShow(readMemory(local(), view.id, Date.now()), view, Date.now())) return;
    const phone = window.matchMedia(under('tablet')).matches;
    // A visitor from a search engine on a phone never gets a popup on the first page.
    if (phone && pages === 1 && cameFromSearch()) return;
    if (view.trigger === 'delay') {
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
  }, [view, open, blocked, reading, pages, show]);

  // Another panel opening takes the buyer's attention: the popup leaves without counting as a close.
  useEffect(() => {
    if (open && blocked) setOpen(false);
  }, [open, blocked]);

  // While a modal is open the page behind is inert and does not scroll, and the assistant bubble hides.
  useEffect(() => {
    if (!open) return;
    document.documentElement.dataset.popup = 'open';
    if (modal) setDialogOpen(true);
    return () => {
      delete document.documentElement.dataset.popup;
      if (modal) setDialogOpen(false);
    };
  }, [open, modal, setDialogOpen]);

  // A top bar sits above the header and pushes the page down by its height (it scrolls away with
  // the page); the height is measured, as its text may wrap to two lines on a phone.
  const barShown = open && view?.format === 'top-bar';
  useEffect(() => {
    const element = bar.current;
    if (!barShown || element === null) return;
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
  }, [barShown]);

  const close = useCallback(() => {
    if (view !== null) recordClosed(local(), view.id, Date.now());
    setOpen(false);
  }, [view]);

  useDialog(open && modal, close, panel, (root) => root.querySelector('h2'));

  if (view === null || !open) return null;

  const used = () => {
    recordClicked(local(), view.id, Date.now());
    setOpen(false);
  };

  const content = (
    <>
      {view.image === undefined ? null : (
        // The picture is the popup's own library image on our media origin, already checked.
        <Picture
          set={view.image.set}
          className="pu-img"
          src={view.image.src}
          alt={view.image.alt}
          {...(view.image.decorative ? { role: 'presentation' } : {})}
        />
      )}
      <div className="pu-text">
        {view.eyebrow === undefined ? null : <p className="pu-eyebrow">{view.eyebrow}</p>}
        <h2 id="pu-title" tabIndex={-1}>
          <bdi>{view.headline}</bdi>
        </h2>
        {view.body === undefined ? null : (
          <p className="pu-body">
            <bdi>{view.body}</bdi>
          </p>
        )}
      </div>
      <div className="pu-actions">
        <Link className="btn" href={view.href} onClick={used}>
          {view.ctaLabel}
        </Link>
        {view.format === 'modal' ? (
          <button className="pu-no" type="button" onClick={close}>
            {view.dismissLabel ?? t('no-thanks')}
          </button>
        ) : null}
      </div>
    </>
  );

  if (!modal) {
    return (
      <section className="pu-bar" aria-label={t('region')} ref={bar}>
        {content}
        <button className="iconbtn pu-x" type="button" aria-label={t('close')} onClick={close}>
          <Icon name="close" />
        </button>
      </section>
    );
  }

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
        {content}
      </div>
    </div>
  );
}
