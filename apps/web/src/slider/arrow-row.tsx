'use client';

import type { ReactNode } from 'react';
import { Icon } from '../icons/icon.tsx';
import { useScrollRow } from './scroll-row.ts';

/**
 * A row that slides sideways, with an arrow button over each end for a mouse (globals.css
 * `.sc-row-wrap`, `.sc-arrow`). It works without script (touch, wheel, and Tab brings an item
 * outside the view into view), and it never shows a scrollbar. With script it adds the arrows, only
 * while the row holds more than it shows. In a right-to-left page the row and the arrows mirror.
 */
export function ArrowRow({
  label,
  previous,
  next,
  className,
  list = true,
  children,
}: {
  /** The accessible name of the row; without it the section around it names the row. */
  readonly label?: string;
  readonly previous: string;
  readonly next: string;
  /** The class of the element that scrolls. */
  readonly className: string;
  /** The items are list items (`li`); else they are drawn in a plain box. */
  readonly list?: boolean;
  readonly children: ReactNode;
}) {
  const row = useScrollRow<HTMLUListElement & HTMLDivElement>();
  // Previous while the row is past its start, Next until its end; no arrows while all of it shows.
  const edges = row.edges === null ? null : { back: !row.edges.start, on: !row.edges.end };
  const Row = list ? 'ul' : 'div';
  return (
    <div
      className="sc-row-wrap"
      {...(label === undefined
        ? {}
        : { role: 'group', 'aria-roledescription': 'carousel', 'aria-label': label })}
    >
      {edges === null ? null : (
        <button
          type="button"
          className="sc-arrow sc-prev"
          aria-label={previous}
          aria-disabled={!edges.back}
          onClick={() => edges.back && row.move(-1)}
        >
          <Icon name="chevl" />
        </button>
      )}
      <Row className={className} ref={row.ref} onScroll={row.onScroll}>
        {children}
      </Row>
      {edges === null ? null : (
        <button
          type="button"
          className="sc-arrow sc-next"
          aria-label={next}
          aria-disabled={!edges.on}
          onClick={() => edges.on && row.move(1)}
        >
          <Icon name="chevr" />
        </button>
      )}
    </div>
  );
}
