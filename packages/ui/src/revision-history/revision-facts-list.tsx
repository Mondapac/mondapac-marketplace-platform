'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Banner } from '../form/banner.tsx';
import { Button } from '../form/button.tsx';
import { RevisionCard } from './revision-card.tsx';

/** One revision of a record whose changes are not itemised (a product version), as the page words it. */
export interface RevisionFactsItem {
  readonly id: string;
  /** "Revision 3". */
  readonly title: string;
  /** "Published", "Live": labels beside the title. */
  readonly badges?: ReactNode;
  /** The one-line summary: "Name changed · Primary photo changed". */
  readonly summary: string;
  /** "Sara K." / "Dates Co" / "Mondapac team": who, already worded. */
  readonly who: string;
  /** "18 Dec 2026, 10:45 am". */
  readonly when: string;
  /** "2 days ago", the same moment as a hover hint. */
  readonly whenHint?: string;
  /** The ISO instant, for `<time>`. */
  readonly dateTime: string;
  /** The facts inside the card ("Decision", "Reason"), each a label and a worded value. */
  readonly facts: readonly { readonly label: string; readonly value: ReactNode }[];
  /** Links under the facts ("Compare with published"). */
  readonly actions?: ReactNode;
}

export interface RevisionFactsListLabels {
  readonly loading: string;
  readonly empty: string;
  readonly error: string;
  readonly retry: string;
  readonly loadMore: string;
  readonly moreFailed: string;
  /** "Showing 20 of 45 revisions"; omitted: no count line. */
  readonly showing?: string;
}

export interface RevisionFactsListProps {
  readonly state: 'loading' | 'error' | 'ready';
  readonly items: readonly RevisionFactsItem[];
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly moreFailed: boolean;
  readonly labels: RevisionFactsListLabels;
  readonly onLoadMore: () => void;
  readonly onRetry: () => void;
}

/**
 * The revisions of a record as collapsed cards (revision history phase 4, product versions): one
 * card per revision with its number, summary, who and when on one line, the newest open; inside,
 * the facts of the revision and its links. Older revisions come a page at a time ("Show older"),
 * with loading, empty and error states.
 */
export function RevisionFactsList({
  state,
  items,
  hasMore,
  loadingMore,
  moreFailed,
  labels,
  onLoadMore,
  onRetry,
}: RevisionFactsListProps) {
  // Each card's own choice once clicked; before that the newest is open. Kept by id, so an older
  // page added below keeps what the reader opened.
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const first = items[0]?.id;
  const isOpen = (id: string) => chosen.get(id) ?? id === first;
  const toggle = (id: string) =>
    setChosen((current) => new Map(current).set(id, !(current.get(id) ?? id === first)));

  if (state === 'loading') {
    return (
      <div role="status">
        <span className="sr-only">{labels.loading}</span>
        <ul aria-hidden="true" className="flex flex-col gap-2">
          {[0, 1, 2].map((row) => (
            <li
              key={row}
              className="flex flex-col gap-2 rounded-md border border-line p-4 motion-safe:animate-pulse"
            >
              <span className="h-3 w-2/5 rounded-sm bg-muted" />
              <span className="h-3 w-3/5 rounded-sm bg-muted" />
            </li>
          ))}
        </ul>
      </div>
    );
  }
  if (state === 'error') {
    return (
      <div className="flex flex-col items-start gap-3">
        <Banner tone="critical">{labels.error}</Banner>
        <Button variant="secondary" onClick={onRetry}>
          {labels.retry}
        </Button>
      </div>
    );
  }
  if (items.length === 0) return <p className="text-sm text-fg-muted">{labels.empty}</p>;
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-2">
        {items.map((item) => (
          <RevisionCard
            key={item.id}
            title={item.title}
            badges={item.badges}
            summary={item.summary}
            meta={
              <>
                <span>{item.who}</span>
                <span aria-hidden="true"> · </span>
                <time dateTime={item.dateTime} title={item.whenHint}>
                  {item.when}
                </time>
              </>
            }
            open={isOpen(item.id)}
            onToggle={() => toggle(item.id)}
          >
            {item.facts.length === 0 ? null : (
              <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
                {item.facts.map((fact) => (
                  <div key={fact.label} className="contents">
                    <dt className="text-fg-muted">{fact.label}</dt>
                    <dd className="min-w-0 wrap-anywhere text-fg">{fact.value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {item.actions === undefined ? null : (
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2">{item.actions}</div>
            )}
          </RevisionCard>
        ))}
      </ul>
      {labels.showing === undefined ? null : (
        <p className="text-sm text-fg-muted">{labels.showing}</p>
      )}
      {hasMore ? (
        <div className="flex flex-col items-center gap-2">
          {moreFailed ? (
            <p role="alert" className="text-sm text-critical-fg">
              {labels.moreFailed}
            </p>
          ) : null}
          <Button variant="secondary" onClick={onLoadMore} disabled={loadingMore}>
            {labels.loadMore}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** One keyset page as a panel reads it; null when the read failed. */
export interface KeysetPage<T, C> {
  readonly items: readonly T[];
  /** What to pass for the next (older) page, or null on the last page. */
  readonly next: C | null;
  readonly total: number;
}

/**
 * The state behind {@link RevisionFactsList}: reads the first page on mount (and when `load`
 * changes), appends older pages on request, keeps the rows shown when a later page fails, and drops
 * an answer that a newer read has overtaken.
 */
export function useKeysetPages<T, C>(load: (next: C | null) => Promise<KeysetPage<T, C> | null>) {
  const [rows, setRows] = useState<readonly T[]>([]);
  const [next, setNext] = useState<C | null>(null);
  const [total, setTotal] = useState(0);
  const [state, setState] = useState<'loading' | 'error' | 'ready'>('loading');
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const ticket = useRef(0);

  const first = useCallback(async () => {
    const mine = (ticket.current += 1);
    setState('loading');
    setMoreFailed(false);
    setLoadingMore(false);
    const page = await load(null);
    if (mine !== ticket.current) return;
    if (page === null) {
      setState('error');
      return;
    }
    setRows(page.items);
    setNext(page.next);
    setTotal(page.total);
    setState('ready');
  }, [load]);

  useEffect(() => {
    void first();
  }, [first]);

  const more = useCallback(async () => {
    if (next === null || loadingMore) return;
    const mine = ticket.current;
    setLoadingMore(true);
    setMoreFailed(false);
    const page = await load(next);
    if (mine !== ticket.current) return;
    setLoadingMore(false);
    if (page === null) {
      setMoreFailed(true);
      return;
    }
    setRows((current) => [...current, ...page.items]);
    setNext(page.next);
    setTotal(page.total);
  }, [load, next, loadingMore]);

  return {
    state,
    rows,
    total,
    hasMore: next !== null,
    loadingMore,
    moreFailed,
    loadMore: () => void more(),
    retry: () => void first(),
  };
}
