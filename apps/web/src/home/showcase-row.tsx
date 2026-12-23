'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Icon } from '../icons/icon.tsx';
import { useScrollRow } from '../slider/scroll-row.ts';

/**
 * A row of cards that slides sideways. It works without script (the row scrolls by touch, wheel
 * and keyboard focus: Tab brings a card outside the view into view). With script it adds the two
 * arrow buttons, only while the row holds more than it shows, and a screen reader meets a named
 * group of products. In a right-to-left page the row and the arrows mirror.
 */
export function ShowcaseRow({
  label,
  tiles = false,
  children,
}: {
  /** The accessible name of the row (the showcase's title). */
  readonly label: string;
  /** Tiles (brands, categories) instead of product cards: narrower items. */
  readonly tiles?: boolean;
  readonly children: ReactNode;
}) {
  const t = useTranslations('home');
  const row = useScrollRow<HTMLUListElement>();
  // Previous while the row is past its start, Next until its end; no arrows while all of it shows.
  const edges = row.edges === null ? null : { back: !row.edges.start, on: !row.edges.end };
  return (
    <div className="sc-row-wrap" role="group" aria-roledescription="carousel" aria-label={label}>
      {edges === null ? null : (
        <button
          type="button"
          className="sc-arrow sc-prev"
          aria-label={t('products-previous', { title: label })}
          aria-disabled={!edges.back}
          onClick={() => edges.back && row.move(-1)}
        >
          <Icon name="chevl" />
        </button>
      )}
      <ul
        className={tiles ? 'sc-row sc-row-tiles' : 'sc-row'}
        ref={row.ref}
        onScroll={row.onScroll}
      >
        {children}
      </ul>
      {edges === null ? null : (
        <button
          type="button"
          className="sc-arrow sc-next"
          aria-label={t('products-next', { title: label })}
          aria-disabled={!edges.on}
          onClick={() => edges.on && row.move(1)}
        >
          <Icon name="chevr" />
        </button>
      )}
    </div>
  );
}
