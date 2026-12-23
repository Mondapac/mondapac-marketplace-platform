'use client';

import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { createBlockReporter, type BlockEvent } from '../storefront/block-stats.ts';
import { privacyControlOn } from '../storefront/showcase-stats.ts';

// Counts how often a module of a published page is shown and clicked (page editor phase 5), around
// the section the module draws, without changing it (the wrapper takes no box of its own). Shown:
// once per page view, when half of it has been on screen. Clicked: any link inside it, by the main
// button (a ctrl or cmd click too) or the middle one (a link opened in a new tab). Only the public
// page wraps its sections here; a preview never does.

let reporter: ReturnType<typeof createBlockReporter> | null = null;
function report(event: BlockEvent) {
  if (typeof window === 'undefined') return;
  reporter ??= createBlockReporter((path, init) => fetch(path, init), {
    privacyControl: privacyControlOn(window.navigator as { globalPrivacyControl?: unknown }),
  });
  reporter.report(event);
}

export function BlockTracker({
  pageId,
  placementId,
  children,
}: {
  readonly pageId: string;
  readonly placementId: string;
  readonly children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const section = box.current?.firstElementChild;
    if (!section || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.5)) {
          report({ pageId, placementId, type: 'impression' });
          observer.disconnect();
        }
      },
      { threshold: 0.5 },
    );
    observer.observe(section);
    return () => observer.disconnect();
  }, [pageId, placementId]);
  const clicked = (target: EventTarget | null) => {
    if ((target as Element | null)?.closest?.('a[href]')) {
      report({ pageId, placementId, type: 'click' });
    }
  };
  return (
    <div
      ref={box}
      style={{ display: 'contents' }}
      onClickCapture={(event) => clicked(event.target)}
      onAuxClickCapture={(event) => {
        if (event.button === 1) clicked(event.target);
      }}
    >
      {children}
    </div>
  );
}
