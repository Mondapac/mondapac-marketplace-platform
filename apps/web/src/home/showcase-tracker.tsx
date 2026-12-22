'use client';

import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import {
  createShowcaseReporter,
  privacyControlOn,
  type ShowcaseEvent,
} from '../storefront/showcase-stats.ts';

// Counts how often a showcase is shown and clicked (showcases phase 5), around the section the
// showcase draws, without changing it. Shown: once per page view, when half of it has been on
// screen (a showcase hidden on this device is never shown). Clicked: any link inside it, by the
// main button (a ctrl or cmd click too) or the middle one (a link opened in a new tab). Cart add
// (related products phase 4): a press of the add button of a card inside it (`data-cart-add`) that
// the cart on screen took (not disabled, not offline), once per page view; it is not confirmed by the server, never with the product. An impression of a row drawn from its fallback source says so.

let reporter: ReturnType<typeof createShowcaseReporter> | null = null;
function report(event: ShowcaseEvent) {
  if (typeof window === 'undefined') return;
  reporter ??= createShowcaseReporter((path, init) => fetch(path, init), {
    privacyControl: privacyControlOn(window.navigator as { globalPrivacyControl?: unknown }),
  });
  reporter.report(event);
}

export function ShowcaseTracker({
  showcaseId,
  fromFallback = false,
  children,
}: {
  readonly showcaseId: string;
  /** The row is drawn from the showcase's fallback source. */
  readonly fromFallback?: boolean;
  readonly children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const cartAdded = useRef(false);
  useEffect(() => {
    const section = box.current?.firstElementChild;
    if (!section || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.5)) {
          report({ showcaseId, type: 'impression', ...(fromFallback ? { fallback: true } : {}) });
          observer.disconnect();
        }
      },
      { threshold: 0.5 },
    );
    observer.observe(section);
    return () => observer.disconnect();
  }, [showcaseId, fromFallback]);
  const clicked = (target: EventTarget | null) => {
    const element = target as Element | null;
    if (element?.closest?.('a[href]')) report({ showcaseId, type: 'click' });
    const add = element?.closest?.('[data-cart-add]');
    if (add && add.getAttribute('aria-disabled') !== 'true' && !cartAdded.current) {
      cartAdded.current = true;
      report({ showcaseId, type: 'cart-add' });
    }
  };
  return (
    <div
      ref={box}
      className="sc-track"
      onClickCapture={(event) => clicked(event.target)}
      onAuxClickCapture={(event) => {
        if (event.button === 1) clicked(event.target);
      }}
    >
      {children}
    </div>
  );
}
