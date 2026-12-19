'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Badge } from '../form/badge.tsx';
import { Button } from '../form/button.tsx';
import { EmptyState } from '../form/empty-state.tsx';
import { LoadError } from '../form/load-error.tsx';
import { ChangeGroup, type ChangeGroupLabels } from './change-group.tsx';
import { RevisionCard } from './revision-card.tsx';
import { REVISION_GROUPS, type RevisionChangeView, type RevisionGroup } from './types.ts';

/** One revision of the list, as the page words it. */
export interface RevisionTimelineItem {
  readonly no: number;
  readonly title: string;
  /** The one-line summary ("249 values added · Longest text changed"; "Created · 0 values"). */
  readonly summary: string;
  /** Who and when on one line. */
  readonly meta: ReactNode;
  readonly bulk: boolean;
  readonly created: boolean;
  readonly counts: readonly { readonly group: RevisionGroup; readonly count: number }[];
}

export interface RevisionTimelineLabels extends ChangeGroupLabels {
  readonly bulk: string;
  readonly expandAll: string;
  readonly loadMore: string;
  readonly loading: string;
  readonly empty: string;
  readonly error: string;
  readonly retry: string;
  readonly changesError: string;
  /** "Showing 2 of 2 revisions". */
  readonly showing: string;
  readonly listLabel: string;
}

export interface RevisionTimelineProps {
  readonly state: 'loading' | 'ready' | 'error';
  readonly items: readonly RevisionTimelineItem[];
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly labels: RevisionTimelineLabels;
  /** Reads the first `limit` changes of one group of one revision, or null when it failed. */
  readonly loadGroup: (
    revisionNo: number,
    group: RevisionGroup,
    limit: number,
  ) => Promise<readonly RevisionChangeView[] | null>;
  readonly onLoadMore: () => void;
  readonly onRetry: () => void;
  /** "Show all N": the Changes view for one revision and group. */
  readonly onShowAll: (revisionNo: number, group: RevisionGroup) => void;
}

type Body =
  | { readonly state: 'loading' }
  | { readonly state: 'failed' }
  | {
      readonly state: 'ready';
      readonly groups: Readonly<Partial<Record<RevisionGroup, readonly RevisionChangeView[]>>>;
    };

const CHIPS = 10;
/** A settings table is read whole up to this many rows; a longer one goes to "Show all". */
const TABLE_ROWS = 25;

/**
 * The Timeline view of a revision history: one collapsed card per revision, the newest open. A
 * card reads its changes only when it opens, group by group, so a bulk change costs ten chips, not
 * hundreds of rows. Loading, empty and error states are part of it.
 */
export function RevisionTimeline({
  state,
  items,
  hasMore,
  loadingMore,
  labels,
  loadGroup,
  onLoadMore,
  onRetry,
  onShowAll,
}: RevisionTimelineProps) {
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const [bodies, setBodies] = useState<ReadonlyMap<number, Body>>(new Map());
  const asked = useRef(new Set<number>());
  const first = items[0]?.no;
  const opened = useRef(false);

  const read = useCallback(
    async (item: RevisionTimelineItem) => {
      if (asked.current.has(item.no)) return;
      asked.current.add(item.no);
      setBodies((current) => new Map(current).set(item.no, { state: 'loading' }));
      const results = await Promise.all(
        item.counts.map(
          async (entry) =>
            [
              entry.group,
              await loadGroup(
                item.no,
                entry.group,
                entry.group === 'added' || entry.group === 'removed' ? CHIPS : TABLE_ROWS,
              ),
            ] as const,
        ),
      );
      if (results.some(([, rows]) => rows === null)) {
        asked.current.delete(item.no);
        setBodies((current) => new Map(current).set(item.no, { state: 'failed' }));
        return;
      }
      const groups: Partial<Record<RevisionGroup, readonly RevisionChangeView[]>> = {};
      for (const [group, rows] of results) groups[group] = rows ?? [];
      setBodies((current) => new Map(current).set(item.no, { state: 'ready', groups }));
    },
    [loadGroup],
  );

  // The newest revision opens once, when the first page arrives.
  useEffect(() => {
    if (opened.current || first === undefined) return;
    opened.current = true;
    const newest = items[0];
    setOpen(new Set([first]));
    if (newest !== undefined) void read(newest);
  }, [first, items, read]);

  function toggle(item: RevisionTimelineItem) {
    const next = new Set(open);
    if (next.has(item.no)) next.delete(item.no);
    else {
      next.add(item.no);
      void read(item);
    }
    setOpen(next);
  }

  function expandAll() {
    setOpen(new Set(items.map((item) => item.no)));
    for (const item of items) void read(item);
  }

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
      <div className="flex justify-end">
        <Button variant="secondary" size="sm" onClick={expandAll}>
          {labels.expandAll}
        </Button>
      </div>
      <ol aria-label={labels.listLabel} className="flex flex-col gap-3">
        {items.map((item) => {
          const body = bodies.get(item.no);
          return (
            <RevisionCard
              key={item.no}
              title={item.title}
              badges={item.bulk ? <Badge tone="attention">{labels.bulk}</Badge> : null}
              summary={item.summary}
              meta={item.meta}
              open={open.has(item.no)}
              onToggle={() => toggle(item)}
            >
              {item.counts.length === 0 ? null : body === undefined || body.state === 'loading' ? (
                <p role="status" className="text-sm text-fg-muted">
                  {labels.loading}
                </p>
              ) : body.state === 'failed' ? (
                <LoadError
                  message={labels.changesError}
                  retryLabel={labels.retry}
                  onRetry={() => void read(item)}
                  className="py-2"
                />
              ) : (
                REVISION_GROUPS.filter((group) => item.counts.some((c) => c.group === group)).map(
                  (group) => (
                    <ChangeGroup
                      key={group}
                      group={group}
                      count={item.counts.find((c) => c.group === group)?.count ?? 0}
                      changes={body.groups[group] ?? []}
                      labels={labels}
                      chipLimit={CHIPS}
                      onShowAll={() => onShowAll(item.no, group)}
                    />
                  ),
                )
              )}
            </RevisionCard>
          );
        })}
      </ol>
      <p className="text-sm text-fg-muted" aria-live="polite">
        {labels.showing}
      </p>
      {hasMore ? (
        <div>
          <Button variant="secondary" loading={loadingMore} onClick={onLoadMore}>
            {labels.loadMore}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
