'use client';

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button } from '../form/button.tsx';
import { EmptyState } from '../form/empty-state.tsx';
import { Icon } from '../icon/icon.tsx';
import { useModal } from '../overlay/dialog.tsx';
import { ChangeGroup, type ChangeGroupLabels } from '../revision-history/change-group.tsx';
import { RevisionCard } from '../revision-history/revision-card.tsx';

/** One change of a settings page as its history shows it; the page words every part. */
export interface SettingsHistoryItem {
  readonly id: string;
  /** "Sara K." / "Mondapac" / "Someone": who, already worded. */
  readonly who: string;
  /** "18 Dec 2026, 10:45 am": the date and time, shown. */
  readonly when: string;
  /** "2 days ago": the same moment as a hover hint (`title`). */
  readonly whenHint?: string;
  /** The ISO instant, for `<time>`. */
  readonly dateTime: string;
  /**
   * With `changes`: the card's summary line ("3 settings changed"). Without: the line under who
   * and when ("Changed: Reason, Status").
   */
  readonly what: string;
  /**
   * The fields of the change with their readable values (revision history phase 3): drawn as a
   * collapsed card with a Setting / Before / After table. A field whose values are not shown has
   * an empty `before` and "Changed" as its `after`. Omitted or empty: the plain line.
   */
  readonly changes?: readonly SettingsChangeRow[];
  /** Actions on the card, under its table (e.g. the SEO card's Restore). */
  readonly actions?: ReactNode;
  /** A card title ("Version 4"); who and when then go on the meta line. Default: who. */
  readonly title?: string;
  /** Labels beside the title ("Current"). */
  readonly badges?: ReactNode;
}

/** One field of a settings change, already worded by the page. */
export interface SettingsChangeRow {
  /** "Audience percent". */
  readonly label: string;
  /** "20", "Off", "—"; empty when the value is not shown. */
  readonly before: string;
  readonly after: string;
}

export type SettingsHistoryState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error' }
  | {
      readonly kind: 'ready';
      readonly items: readonly SettingsHistoryItem[];
      readonly hasMore: boolean;
      readonly loadingMore: boolean;
      /** A "show more" that failed: the rows stay, the button says so. */
      readonly moreFailed: boolean;
    };

export interface SettingsHistoryDrawerProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly state: SettingsHistoryState;
  readonly onLoadMore: () => void;
  readonly onRetry: () => void;
  /** Read-only details shown above the change list (a record's fields and status). */
  readonly intro?: ReactNode;
  readonly labels: {
    readonly title: string;
    readonly close: string;
    readonly loading: string;
    readonly emptyTitle: string;
    readonly emptyBody: string;
    readonly error: string;
    readonly retry: string;
    readonly loadMore: string;
    readonly moreFailed: string;
    /** The table heads of a card; needed when an item carries `changes`. */
    readonly setting?: string;
    readonly before?: string;
    readonly after?: string;
  };
}

const ICON_BUTTON =
  'flex size-(--mp-size-control) shrink-0 items-center justify-center rounded-md text-fg-secondary hover:bg-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-focus';

/**
 * The change history of a settings page (panel settings T3a/T3b): a modal panel from the
 * inline-end edge, built on the native `<dialog>` as the notices drawer is (focus trap, Escape,
 * focus back to the "View history" button), with loading, empty and error states.
 */
export function SettingsHistoryDrawer({
  open,
  onClose,
  state,
  onLoadMore,
  onRetry,
  intro,
  labels,
}: SettingsHistoryDrawerProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useModal(ref, open);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      data-density="touch"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
      className="m-0 ms-auto h-dvh max-h-none w-full max-w-none overflow-hidden bg-transparent p-0 text-start text-fg backdrop:bg-scrim backdrop:backdrop-blur-sm motion-reduce:backdrop:backdrop-blur-none sm:w-(--mp-size-sheet) xl:w-(--mp-size-sheet-wide)"
    >
      {open ? (
        <div className="flex h-full flex-col border-line bg-surface shadow-(--mp-shadow-elevation-floating) sm:border-s">
          <div className="flex items-center gap-2 px-4 pt-3 sm:px-6">
            <h2 id={titleId} className="min-w-0 flex-1 truncate text-lg font-semibold">
              {labels.title}
            </h2>
            <button
              type="button"
              aria-label={labels.close}
              onClick={onClose}
              className={ICON_BUTTON}
            >
              <Icon name="x" />
            </button>
          </div>
          <div className="mt-3 min-h-0 flex-1 overflow-y-auto border-t border-line">
            {intro ?? null}
            {state.kind === 'loading' ? (
              <div role="status">
                <span className="sr-only">{labels.loading}</span>
                <ul aria-hidden="true" className="divide-y divide-line-row">
                  {[0, 1, 2, 3].map((row) => (
                    <li
                      key={row}
                      className="flex flex-col gap-2 px-4 py-3 motion-safe:animate-pulse sm:px-6"
                    >
                      <span className="h-3 w-3/5 rounded-sm bg-muted" />
                      <span className="h-3 w-2/5 rounded-sm bg-muted" />
                    </li>
                  ))}
                </ul>
              </div>
            ) : state.kind === 'error' ? (
              <div role="alert" className="flex flex-col items-center gap-3 px-4 py-8 text-center">
                <span className="flex size-(--mp-size-control-lg) items-center justify-center rounded-full bg-critical-bg text-critical-fg">
                  <Icon name="alert-circle" />
                </span>
                <p className="max-w-prose text-sm text-fg-muted">{labels.error}</p>
                <Button variant="secondary" onClick={onRetry}>
                  {labels.retry}
                </Button>
              </div>
            ) : state.items.length === 0 ? (
              <EmptyState
                size="compact"
                icon="clock"
                title={labels.emptyTitle}
                body={labels.emptyBody}
              />
            ) : (
              <>
                <SettingsHistoryList items={state.items} labels={labels} />
                {state.hasMore ? (
                  <div className="flex flex-col items-center gap-2 p-4">
                    {state.moreFailed ? (
                      <p role="alert" className="text-sm text-critical-fg">
                        {labels.moreFailed}
                      </p>
                    ) : null}
                    <Button variant="secondary" onClick={onLoadMore} disabled={state.loadingMore}>
                      {labels.loadMore}
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      ) : null}
    </dialog>
  );
}

/**
 * The changes of a settings history: a collapsed card per change that carries `changes` (the
 * newest open, the others one click away), the plain who · when line for one that does not.
 */
export function SettingsHistoryList({
  items,
  labels,
}: {
  readonly items: readonly SettingsHistoryItem[];
  readonly labels: Pick<SettingsHistoryDrawerProps['labels'], 'setting' | 'before' | 'after'>;
}) {
  // Each card's own choice once clicked; before that, the newest change is open and the rest are
  // closed. Kept by id, so older pages added below or a refresh keep what the reader opened.
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const first = items[0]?.id;
  const isOpen = (id: string) => chosen.get(id) ?? id === first;
  const toggle = (id: string) =>
    setChosen((current) => new Map(current).set(id, !(current.get(id) ?? id === first)));
  const groupLabels: ChangeGroupLabels = {
    title: () => '',
    field: labels.setting ?? '',
    before: labels.before ?? '',
    after: labels.after ?? '',
    showAll: () => '',
    added: '',
    removed: '',
  };
  return (
    <ul className="flex flex-col gap-2 p-4 sm:px-6">
      {items.map((item) => {
        const time = (
          <time dateTime={item.dateTime} title={item.whenHint}>
            <bdi>{item.when}</bdi>
          </time>
        );
        const whoWhen = (
          <>
            <bdi>{item.who}</bdi>
            <span aria-hidden="true"> · </span>
            {time}
          </>
        );
        // A titled card ("Version 4") says who and when under its summary; otherwise who and when
        // are the card's first line.
        const title = item.title ?? whoWhen;
        const meta = item.title === undefined ? undefined : whoWhen;
        if (item.changes === undefined || item.changes.length === 0) {
          return (
            <li key={item.id} className="flex flex-col gap-1 rounded-md border border-line p-4">
              <span className="flex flex-wrap items-center gap-2 text-sm wrap-anywhere text-fg">
                <span className="font-semibold">{title}</span>
                {item.badges}
              </span>
              {item.what === '' ? null : (
                <span className="text-sm wrap-anywhere text-fg">{item.what}</span>
              )}
              {meta === undefined ? null : <span className="text-sm text-fg-muted">{meta}</span>}
              {item.actions === undefined ? null : <div className="mt-2">{item.actions}</div>}
            </li>
          );
        }
        return (
          <RevisionCard
            key={item.id}
            title={title}
            badges={item.badges}
            summary={item.what}
            meta={meta}
            open={isOpen(item.id)}
            onToggle={() => toggle(item.id)}
          >
            <ChangeGroup
              group="settings"
              count={item.changes.length}
              changes={item.changes.map((change) => ({
                group: 'settings',
                label: change.label,
                item: null,
                locale: null,
                before: change.before,
                after: change.after,
              }))}
              labels={groupLabels}
              onShowAll={() => undefined}
            />
            {item.actions === undefined ? null : <div className="mt-3">{item.actions}</div>}
          </RevisionCard>
        );
      })}
    </ul>
  );
}

/** One page of a settings history as the panel's API client answers it; null: it failed. */
export interface HistoryPageData<T> {
  readonly items: readonly T[];
  readonly next: string | null;
}

/**
 * The state behind {@link SettingsHistoryDrawer}: loads the first page when the drawer opens (and
 * again on every open, so it shows the newest), appends the next page on request, and keeps the
 * rows already shown when a later page fails. `load` returns null when the read failed.
 */
export function useSettingsHistory<T extends { readonly id: string }>(
  load: (after: string | null) => Promise<HistoryPageData<T> | null>,
) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<readonly T[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [phase, setPhase] = useState<'loading' | 'error' | 'ready'>('loading');
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  // A response for a drawer that has closed or reopened since is dropped.
  const generation = useRef(0);

  const first = useCallback(async () => {
    const mine = (generation.current += 1);
    setPhase('loading');
    setMoreFailed(false);
    // A later page still loading when the drawer closed never clears its own flag (its answer is
    // dropped), so a fresh read clears it here or "Show older" would stay disabled.
    setLoadingMore(false);
    const page = await load(null);
    if (mine !== generation.current) return;
    if (page === null) {
      setPhase('error');
      return;
    }
    setRows(page.items);
    setNext(page.next);
    setPhase('ready');
  }, [load]);

  useEffect(() => {
    if (open) void first();
    else generation.current += 1;
  }, [open, first]);

  const more = useCallback(async () => {
    if (next === null || loadingMore) return;
    const mine = generation.current;
    setLoadingMore(true);
    setMoreFailed(false);
    const page = await load(next);
    if (mine !== generation.current) return;
    setLoadingMore(false);
    if (page === null) {
      setMoreFailed(true);
      return;
    }
    setRows((current) => [...current, ...page.items]);
    setNext(page.next);
  }, [load, next, loadingMore]);

  return {
    open,
    show: useCallback(() => setOpen(true), []),
    close: useCallback(() => setOpen(false), []),
    rows,
    phase,
    hasMore: next !== null,
    loadingMore,
    moreFailed,
    retry: first,
    more,
  };
}
