'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../icons/icon.tsx';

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
  const list = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState<{ start: boolean; end: boolean } | null>(null);
  const measure = useCallback(() => {
    const el = list.current;
    if (el === null) return;
    // scrollLeft is negative in a right-to-left row: compare distances, not signs.
    const travelled = Math.abs(el.scrollLeft);
    const room = el.scrollWidth - el.clientWidth;
    setEdges(room > 4 ? { start: travelled > 4, end: travelled < room - 4 } : null);
  }, []);
  useEffect(() => {
    measure();
    const el = list.current;
    if (el === null || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure]);
  function move(direction: 1 | -1) {
    const el = list.current;
    if (el === null) return;
    const rtl = getComputedStyle(el).direction === 'rtl';
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({
      left: direction * (rtl ? -1 : 1) * el.clientWidth * 0.9,
      behavior: reduced ? 'auto' : 'smooth',
    });
  }
  return (
    <div className="sc-row-wrap" role="group" aria-roledescription="carousel" aria-label={label}>
      {edges === null ? null : (
        <button
          type="button"
          className="sc-arrow sc-prev"
          aria-label={t('products-previous', { title: label })}
          aria-disabled={!edges.start}
          onClick={() => edges.start && move(-1)}
        >
          <Icon name="chevl" />
        </button>
      )}
      <ul className={tiles ? 'sc-row sc-row-tiles' : 'sc-row'} ref={list} onScroll={measure}>
        {children}
      </ul>
      {edges === null ? null : (
        <button
          type="button"
          className="sc-arrow sc-next"
          aria-label={t('products-next', { title: label })}
          aria-disabled={!edges.end}
          onClick={() => edges.end && move(1)}
        >
          <Icon name="chevr" />
        </button>
      )}
    </div>
  );
}
