'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { ProductCard } from '../home/product-card.tsx';
import type { ShelfCard } from '../storefront/types.ts';
import { loadMoreProducts, type LoadMoreRequest } from './load-more.ts';
import { listingHref, type ListingState } from './listing-state.ts';
import { maxThroughOf, type ListingSettings } from './listing-settings.ts';

// A listing's product grid that loads more products (buyer mobile plan M3, storefront lazy load
// phase 3). The server renders the pages `state.page` to `through`; the next page is appended
// either by a click on "Load more" or, in the automatic style, when the end of the list comes
// near, for the first `autoLoads` loads, and by the button after that. Every load writes
// `?through=N` to the address with replaceState, so refresh and a shared link show the same
// list; the card last opened is kept in the history entry, so Back returns to it. Until the
// script has run, the numbered pager (children) is the way on and is in the HTML for crawlers.
// The list stops at the setting's cap, where a "Next page" link opens the next numbered page.
// Strings and counts come from messages and data.

interface Props {
  readonly items: readonly ShelfCard[];
  /** The last page the items hold. */
  readonly through: number;
  readonly hasMore: boolean;
  /** Matching products; absent when the source gives no total (the API). */
  readonly total?: number;
  readonly pageSize: number;
  /** How this listing loads more (never `numbered`: that listing has no load-more grid). */
  readonly settings: ListingSettings;
  readonly scope: LoadMoreRequest['scope'];
  readonly state: ListingState;
  /** The listing's address (with the search words), for the link that takes over at the limit. */
  readonly path: string;
  /** The numbered pager, which the phone hides once Load more works. */
  readonly children?: ReactNode;
  /** The class of the product grid: the listings' `grid`, or a store's and brand's `shop-grid`. */
  readonly gridClass?: string;
  /** The store the cards are listed in (a store's Products tab), for the card's link. */
  readonly sellerId?: string;
}

/**
 * The listing's filters and sort as a query string, without the page. The address's own query
 * (the search words, `direct`, the API's attribute and price filters) comes with it.
 */
function queryOf(path: string, state: ListingState): string {
  const href = listingHref(path, { ...state, page: 1 });
  return href.split('?', 2)[1] ?? '';
}

/** How far before the end of the list (px, about two rows) the next batch starts loading. */
const NEAR_END = 480;

export function LoadMoreGrid({
  items,
  through,
  hasMore,
  total,
  pageSize,
  settings,
  scope,
  state,
  path,
  children,
  gridClass = 'grid',
  sellerId,
}: Props) {
  const t = useTranslations('catalog');
  const [loaded, setLoaded] = useState(items);
  const [last, setLast] = useState(through);
  const [more, setMore] = useState(hasMore);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  // Loads done on this list, including the ones a shared or returned-to address already holds.
  const [loads, setLoads] = useState(through - state.page);
  const grid = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const focusAt = useRef<number | null>(null);
  const running = useRef(false);

  const cap = maxThroughOf({ ...settings, pageSize });
  const atCap = last >= cap;
  // Automatic style: the first `autoLoads` loads come by themselves (0 = always); then the button.
  const automatic =
    settings.style === 'auto' && (settings.autoLoads === 0 || loads < settings.autoLoads);

  useEffect(() => setReady(true), []);

  // After a click's append, focus goes to the first new product so keyboard and screen reader
  // users continue from there; an automatic load leaves focus where it is.
  useLayoutEffect(() => {
    const index = focusAt.current;
    if (index === null) return;
    focusAt.current = null;
    grid.current?.children[index]?.querySelector<HTMLElement>('a')?.focus({ preventScroll: true });
  }, [loaded]);

  // Back from a product: the card last opened was kept in this history entry; scroll to it.
  useEffect(() => {
    const kept = window.history.state as { lm?: { key?: unknown; index?: unknown } } | null;
    const place = kept?.lm;
    if (place?.key !== window.location.pathname + window.location.search) return;
    if (typeof place.index !== 'number') return;
    const card = grid.current?.children[place.index];
    if (card instanceof HTMLElement) card.scrollIntoView({ block: 'center' });
  }, []);

  const remember = (event: MouseEvent<HTMLDivElement>) => {
    // The card the click is in: the ancestor that is a direct child of the grid.
    let card: HTMLElement | null = event.target as HTMLElement;
    while (card !== null && card.parentElement !== grid.current) card = card.parentElement;
    const index = card === null ? -1 : Array.prototype.indexOf.call(grid.current?.children, card);
    if (index < 0) return;
    window.history.replaceState(
      {
        ...(window.history.state as Record<string, unknown> | null),
        lm: { key: window.location.pathname + window.location.search, index },
      },
      '',
    );
  };

  const shown = (state.page - 1) * pageSize + loaded.length;
  const count =
    total !== undefined
      ? t('showing', { shown: Math.min(shown, total), total })
      : t('showing-some', { shown });

  const loadMore = async (byClick: boolean) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const next = last + 1;
      const page = await loadMoreProducts({
        scope,
        query: queryOf(path, state),
        page: next,
        pageSize,
      });
      if (page === null) throw new Error('load-more refused');
      const known = new Set(loaded.map((p) => p.id));
      const added = page.items.filter((p) => !known.has(p.id));
      const all = [...loaded, ...added];
      focusAt.current = byClick ? loaded.length : null;
      setLoaded(all);
      setLast(next);
      setLoads(loads + 1);
      setMore(page.hasMore);
      const now = (state.page - 1) * pageSize + all.length;
      setAnnouncement(
        total !== undefined
          ? t('loaded', { count: added.length, shown: Math.min(now, total), total })
          : t('loaded-some', { count: added.length, shown: now }),
      );
      const url = new URL(window.location.href);
      url.searchParams.set('through', String(next));
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`);
    } catch {
      focusAt.current = null;
      setFailed(true);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  // The automatic load: when the end marker comes within about two rows of the screen, the next
  // batch is fetched. Re-observing after every batch fires again at once if the list is still
  // short. A failure stops it until "Try again", so a broken read is never repeated forever.
  useEffect(() => {
    const marker = end.current;
    if (!ready || !automatic || !more || atCap || failed || busy || marker === null) return;
    const near = () => marker.getBoundingClientRect().top < window.innerHeight + NEAR_END;
    const watcher =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(
            (entries) => {
              if (entries.some((entry) => entry.isIntersecting)) void loadMore(false);
            },
            { rootMargin: `0px 0px ${NEAR_END}px 0px` },
          );
    watcher?.observe(marker);
    // A jump to the footer (End key, dragging the scrollbar) passes the marker without it ever
    // being seen, which an observer does not report: a scroll check covers that.
    let frame = 0;
    const onScroll = () => {
      if (frame !== 0) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        if (near()) void loadMore(false);
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      watcher?.disconnect();
      window.removeEventListener('scroll', onScroll);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
    // `loadMore` closes over the list it appends to, which these dependencies change with.
  }, [ready, automatic, more, atCap, failed, busy, last]);

  const noScript = typeof IntersectionObserver === 'undefined';
  const showButton = more && !atCap && !automatic;
  // Without IntersectionObserver the automatic style gives the button at once.
  const showFallbackButton = more && !atCap && automatic && noScript && ready;

  return (
    <div className="lm-wrap" data-lm={ready ? 'on' : 'off'}>
      <div className={gridClass} ref={grid} onClickCapture={remember}>
        {loaded.map((p) => (
          <ProductCard key={p.id} product={p} sellerId={sellerId} />
        ))}
        {busy
          ? Array.from({ length: Math.min(pageSize, 6) }, (_, i) => (
              <div key={`skel-${i}`} className="skel card" aria-hidden="true" />
            ))
          : null}
      </div>
      <div className="lm">
        <p className="lm-count num">{count}</p>
        {failed ? (
          <div className="lm-error">
            <p role="alert">{t('load-more-failed')}</p>
            {automatic && !noScript ? (
              <button
                className="btn ghost lm-btn"
                type="button"
                onClick={() => void loadMore(true)}
              >
                {t('try-again')}
              </button>
            ) : null}
          </div>
        ) : null}
        {more && atCap ? (
          <Link className="btn ghost lm-btn" href={listingHref(path, { ...state, page: last + 1 })}>
            {t('next-page')}
          </Link>
        ) : showButton || showFallbackButton ? (
          <button
            className="btn ghost lm-btn"
            type="button"
            onClick={() => void loadMore(true)}
            aria-busy={busy}
          >
            {busy ? t('loading-more') : t('load-more')}
          </button>
        ) : null}
        {!more ? (
          <div className="lm-end">
            <p>{total !== undefined ? t('seen-all', { total }) : t('seen-all-some', { shown })}</p>
            <button type="button" className="lm-top" onClick={() => window.scrollTo({ top: 0 })}>
              {t('back-to-top')}
            </button>
          </div>
        ) : null}
        <p className="sr-only" role="status" aria-live="polite">
          {announcement}
        </p>
      </div>
      <div ref={end} className="lm-end-marker" aria-hidden="true" />
      {children}
    </div>
  );
}
