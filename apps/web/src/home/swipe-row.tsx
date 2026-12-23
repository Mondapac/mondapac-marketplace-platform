'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useScrollRow } from '../slider/scroll-row.ts';

// A section that swipes on a phone (page editor design v5): its columns sit in one scrolling row,
// the next one partly visible. The row is a scroll container, so it works without JavaScript
// (touch, and the arrow keys once it has focus); the buttons add previous and next for a mouse or
// a keyboard that does not scroll it. On a wide screen the buttons are hidden and the columns sit
// side by side as the preset says (CSS, globals.css `.pl-swipe`).
export function SwipeRow({
  label,
  children,
  always = false,
}: {
  readonly label: string | undefined;
  readonly children: ReactNode;
  /** A row that scrolls and shows its buttons on every screen (the Tiles row), not only on a phone. */
  readonly always?: boolean;
}) {
  const t = useTranslations('home');
  const row = useScrollRow<HTMLDivElement>({ share: 0.8 });
  // Previous is off at the start of the row and Next at its end; both while all of it shows.
  const ends = row.edges ?? { start: true, end: row.ready };
  const step = row.move;
  return (
    <div className={always ? 'pl-swipe tile-swipe' : 'pl-swipe'}>
      <div
        ref={row.ref}
        className="pl-swipe-row"
        role="group"
        aria-roledescription="carousel"
        aria-label={label}
        // A scroll container that cannot be tabbed to cannot be scrolled by keyboard.
        tabIndex={0}
        onScroll={row.onScroll}
      >
        {children}
      </div>
      <div className="pl-swipe-nav">
        <button type="button" disabled={ends.start} onClick={() => step(-1)}>
          {t('swipe-previous')}
        </button>
        <button type="button" disabled={ends.end} onClick={() => step(1)}>
          {t('swipe-next')}
        </button>
      </div>
    </div>
  );
}
