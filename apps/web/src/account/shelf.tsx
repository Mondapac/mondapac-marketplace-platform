'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icon } from '../icons/icon.tsx';
import { useScrollRow } from '../slider/scroll-row.ts';

/**
 * A section of the account home with one row of cards that scrolls sideways (the "You" hub,
 * option D): its h2 and a "See all" link on one row, then the cards. Server-rendered, the row is a
 * plain list that scrolls with CSS scroll-snap, so it works without JavaScript; with JavaScript,
 * at 900px and wider, Previous and Next buttons scroll it by one card and turn off at its ends.
 * The buttons follow the page direction: Next goes left on a right-to-left page.
 */
export function Shelf({
  id,
  title,
  seeAll,
  children,
}: {
  /** The h2's id; the section is named by it. */
  readonly id: string;
  readonly title: string;
  readonly seeAll?: { readonly href: string; readonly label: string };
  readonly children: ReactNode;
}) {
  const t = useTranslations('account.you');
  // One card (and its gap) per step; no arrows while every card shows.
  const row = useScrollRow<HTMLUListElement>({ step: 'item' });
  const ends = row.edges ?? { start: true, end: true };
  const step = (forward: boolean) => row.move(forward ? 1 : -1);

  return (
    <section className="you-shelf" aria-labelledby={id} aria-roledescription="carousel">
      <div className="you-head">
        <h2 id={id}>{title}</h2>
        <div className="you-head-acts">
          {ends.start && ends.end ? null : (
            <span className="you-arrows">
              <button
                type="button"
                className="iconbtn"
                aria-label={t('previous', { section: title })}
                aria-disabled={ends.start || undefined}
                onClick={() => {
                  if (!ends.start) step(false);
                }}
              >
                <Icon name="chevl" />
              </button>
              <button
                type="button"
                className="iconbtn"
                aria-label={t('next', { section: title })}
                aria-disabled={ends.end || undefined}
                onClick={() => {
                  if (!ends.end) step(true);
                }}
              >
                <Icon name="chevr" />
              </button>
            </span>
          )}
          {seeAll ? (
            <Link className="you-all" href={seeAll.href}>
              {seeAll.label}
            </Link>
          ) : null}
        </div>
      </div>
      <ul ref={row.ref} className="you-row" onScroll={row.onScroll}>
        {children}
      </ul>
    </section>
  );
}
