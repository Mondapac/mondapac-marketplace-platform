'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '../form/button.tsx';
import { EmptyState } from '../form/empty-state.tsx';
import { LoadError } from '../form/load-error.tsx';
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
  /** The list's accessible name ("Revisions of this product"). */
  readonly listLabel: string;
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
      <div role="status" aria-label={labels.loading} className="flex flex-col gap-3">
        {[0, 1, 2].map((index) => (
          <div
            key={index}
            aria-hidden="true"
            className="h-20 animate-pulse rounded-md border border-line bg-muted"
          />
        ))}
      </div>
    );
  }
  if (state === 'error') {
    return (
      <LoadError
        message={labels.error}
        retryLabel={labels.retry}
        onRetry={onRetry}
        className="py-2"
      />
    );
  }
  if (items.length === 0) return <EmptyState size="compact" icon="clock" title={labels.empty} />;
  return (
    <div className="flex flex-col gap-3">
      <ol aria-label={labels.listLabel} className="flex flex-col gap-3">
        {items.map((item) => (
          <RevisionCard
            key={item.id}
            title={item.title}
            badges={item.badges}
            summary={item.summary}
            meta={
              <>
                <bdi>{item.who}</bdi>{' '}
                <span className="whitespace-nowrap">
                  <span aria-hidden="true">· </span>
                  <time dateTime={item.dateTime} title={item.whenHint}>
                    <bdi>{item.when}</bdi>
                  </time>
                </span>
              </>
            }
            open={isOpen(item.id)}
            onToggle={() => toggle(item.id)}
          >
            {item.facts.length === 0 ? null : (
              <dl className="grid grid-cols-1 gap-x-4 text-sm sm:grid-cols-[max-content_1fr] sm:gap-y-2">
                {item.facts.map((fact, index) => (
                  <div key={fact.label} className="contents">
                    <dt className={`text-fg-muted ${index === 0 ? '' : 'mt-3 sm:mt-0'}`}>
                      {fact.label}
                    </dt>
                    <dd className="mt-0.5 min-w-0 wrap-anywhere text-fg sm:mt-0">{fact.value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {item.actions === undefined ? null : (
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2">{item.actions}</div>
            )}
          </RevisionCard>
        ))}
      </ol>
      {labels.showing === undefined ? null : (
        <p className="text-sm text-fg-muted" aria-live="polite">
          {labels.showing}
        </p>
      )}
      {hasMore ? (
        <div className="flex flex-col items-start gap-2">
          {moreFailed ? (
            <p role="alert" className="text-sm text-critical-fg">
              {labels.moreFailed}
            </p>
          ) : null}
          <Button variant="secondary" loading={loadingMore} onClick={onLoadMore}>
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
  // A second click while a page is on its way reads nothing: state updates are not seen in time.
  const inFlight = useRef(false);

  const first = useCallback(async () => {
    const mine = (ticket.current += 1);
    inFlight.current = false;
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
    if (next === null || inFlight.current) return;
    inFlight.current = true;
    const mine = ticket.current;
    setLoadingMore(true);
    setMoreFailed(false);
    const page = await load(next);
    if (mine !== ticket.current) return;
    inFlight.current = false;
    setLoadingMore(false);
    if (page === null) {
      setMoreFailed(true);
      return;
    }
    setRows((current) => [...current, ...page.items]);
    setNext(page.next);
    setTotal(page.total);
  }, [load, next]);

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
