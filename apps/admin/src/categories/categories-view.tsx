'use client';

import { Banner, EmptyState, LoadError, Select, TextField, DetailSkeleton } from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { API_FEATURE_SETS, type FeatureSetList } from '../attributes/types.ts';
import { CreateCategoryDialog, ReviewNoteDialog } from './category-dialogs.tsx';
import { CategoryProblemBanner } from './category-problem.tsx';
import { CategorySummary } from './category-summary.tsx';
import { CategoryTree } from './category-tree.tsx';
import { TreeHeaderActions } from './tree-header-actions.tsx';
import { dropIndex, placeOf } from './restructure-model.ts';
import { useSentForReview } from '../shared/review-note.tsx';
import { Button } from '@mondapac/ui';
import {
  ancestorIds,
  branchIds,
  indexOf,
  isFiltering,
  missingCounts,
  nameOf,
  visibleRows,
} from './tree-model.ts';
import { readTreeViewState, writeTreeViewState } from './tree-view-state.ts';
import { useCategoryCall } from './use-category-call.ts';
import {
  API_CATEGORIES,
  CATEGORIES_PATH,
  STATUS_FILTERS,
  type CategoryRow,
  type StatusFilter,
  type TreeBody,
  type WriteWrap,
} from './types.ts';
import { languageName } from '../shared/intl.ts';

/** Where a reorder goes: one step (the row menu, Alt + arrow) or a place among the siblings. */
type ReorderTo = { readonly direction: 'up' | 'down' } | { readonly index: number };

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
type Load = 'loading' | 'ready' | 'failed';
const WIDE = '(min-width: 1024px)';

/**
 * The category tree of the Market with a summary of the picked category beside it. The summary has
 * nothing to type; editing is the category's own page. From 1024 px the summary sits in a third
 * column; below it the tree takes the width and a pick opens the category's page. The picked
 * category is kept in the address (`?c=<id>`): a link opens its branch and brings the row into
 * view, and the way back from the category's page restores the branch, the search and the row.
 */
export function CategoriesView({
  canEdit,
  canRestructure = false,
  canManageTax = false,
  csrfToken = '',
  canImport = false,
  storefrontOrigin = null,
}: {
  readonly canEdit: boolean;
  /** `catalog.category-tree.import`: Export the tree and Import from a file. */
  readonly canImport?: boolean;
  /** `catalog.category-tree.restructure`: Move, Merge and Archive. */
  readonly canRestructure?: boolean;
  /** `catalog.category-tax.manage`: a move that changes inherited tax. */
  readonly canManageTax?: boolean;
  readonly csrfToken?: string;
  /** The storefront's address, for View on site in the summary; null where it is not configured. */
  readonly storefrontOrigin?: string | null;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('categories');
  const tl = useTranslations('load');
  const router = useRouter();
  const [load, setLoad] = useState<Load>('loading');
  const [tree, setTree] = useState<TreeBody | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // The picked category is kept in the address (`?c=<id>`), so a reload or a shared link opens it.
  const choose = (id: string | null) => {
    setSelectedId(id);
    try {
      const url = new URL(window.location.href);
      if (id === null) url.searchParams.delete('c');
      else url.searchParams.set('c', id);
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    } catch {
      // A browser that refuses the address change still has the pick in the page.
    }
  };
  // The address's pick is read once; it is opened (branch, scroll) when the tree arrives.
  const fromAddress = useRef<string | null>(null);
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('c');
    if (wanted !== null && UUID_SHAPE.test(wanted)) {
      fromAddress.current = wanted;
      setSelectedId(wanted);
    }
  }, []);
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [missing, setMissing] = useState('');
  const [featureSet, setFeatureSet] = useState('');
  const [sets, setSets] = useState<FeatureSetList['items']>([]);
  const [adding, setAdding] = useState(false);
  const [reordering, setReordering] = useState<{
    readonly id: string;
    readonly to: ReorderTo;
    readonly undoing: boolean;
  } | null>(null);
  // The last move, so Undo can put the category back. `after` is the tree version the move made;
  // once another admin changes the tree, Undo goes away rather than failing.
  const [undo, setUndo] = useState<{
    readonly id: string;
    readonly name: string;
    readonly index: number;
    readonly after: number | null;
  } | null>(null);
  const [opened, setOpened] = useState<{ readonly id: string; readonly name: string } | null>(null);
  const [unknownPick, setUnknownPick] = useState(false);
  const [version, setVersion] = useState(0);
  const move = useCategoryCall(csrfToken);
  const sentForReview = useSentForReview();
  // What the admin had open when they left for a category page comes back with them.
  const restored = useRef(false);
  useEffect(() => {
    // Only the way back from a category page (its link carries `?c=`) restores the view; a fresh
    // visit starts clean.
    const returning = new URLSearchParams(window.location.search).has('c');
    const kept = returning ? readTreeViewState(window.sessionStorage) : null;
    if (kept !== null) {
      setTyped(kept.q);
      setQ(kept.q.trim());
      setStatus(kept.status);
      setMissing(kept.missing);
      setFeatureSet(kept.featureSet);
      setExpanded(new Set(kept.expanded));
    }
    restored.current = true;
  }, []);
  const latest = useRef(0);
  // What the last write says (read out politely, also shown), and the row to focus once the tree
  // has been read again.
  const [note, setNote] = useState<string | null>(null);
  const focusAfter = useRef<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), 250);
    return () => clearTimeout(timer);
  }, [typed]);

  // The feature sets the filter offers; if they cannot be read, the filter is left out.
  useEffect(() => {
    let live = true;
    void callApi<FeatureSetList>('GET', API_FEATURE_SETS).then((r) => {
      if (live && r.ok) setSets(r.body?.items ?? []);
    });
    return () => {
      live = false;
    };
  }, []);

  const fetchTree = useCallback(async () => {
    const ticket = ++latest.current;
    setLoad('loading');
    const result = await callApi<TreeBody>('GET', API_CATEGORIES);
    if (ticket !== latest.current) return;
    if (!result.ok) {
      if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setLoad('failed');
      return;
    }
    setTree(result.body);
    // The departments start open, so the first level of groups is in view.
    setExpanded((previous) =>
      previous.size > 0
        ? previous
        : new Set(result.body.categories.filter((c) => c.depth === 0).map((c) => c.id)),
    );
    setLoad('ready');
  }, []);

  useEffect(() => {
    void fetchTree();
  }, [fetchTree]);

  const rows = tree?.categories ?? [];
  const filter = useMemo(
    () => ({
      q,
      status,
      missing: missing === '' ? null : missing,
      featureSetId: featureSet === '' ? null : featureSet,
    }),
    [q, status, missing, featureSet],
  );
  const missingByLocale = useMemo(
    () => missingCounts(rows, tree?.supportedLocales ?? []),
    [rows, tree],
  );
  const list = useMemo(() => visibleRows(rows, expanded, filter), [rows, expanded, filter]);
  const indexed = useMemo(() => indexOf(rows), [rows]);

  // After a write the tree is read again: focus goes to the row the admin worked on (the moved
  // one, the new one, the one whose dialog closed). A row that is gone gets no focus.
  useEffect(() => {
    const id = focusAfter.current;
    if (id === null || load !== 'ready') return;
    // One try after the tree is read again; a row that is gone gets no focus and no later retry.
    focusAfter.current = null;
    document.querySelector<HTMLElement>(`[data-row-id="${id}"]`)?.focus();
  }, [list, load]);

  // The pick of a link: open the branches above it, then bring its row into view, once.
  const scrollTo = useRef<string | null>(null);
  useEffect(() => {
    if (load !== 'ready' || tree === null) return;
    const wanted = fromAddress.current;
    if (wanted === null) return;
    fromAddress.current = null;
    if (!tree.categories.some((row) => row.id === wanted)) {
      setUnknownPick(true);
      choose(null);
      return;
    }
    const above = ancestorIds(tree.categories, wanted);
    if (above.length > 0) setExpanded((previous) => new Set([...previous, ...above]));
    scrollTo.current = wanted;
    // `choose` only writes the address; the effect is for the tree that has just arrived.
  }, [load, tree]);
  useEffect(() => {
    const id = scrollTo.current;
    if (id === null || load !== 'ready') return;
    scrollTo.current = null;
    const row = document.querySelector<HTMLElement>(`[data-row-id="${id}"]`);
    if (typeof row?.scrollIntoView === 'function') row.scrollIntoView({ block: 'center' });
  }, [list, load]);

  // Keep what is open for the way back from a category page.
  useEffect(() => {
    if (load !== 'ready' || !restored.current) return;
    writeTreeViewState(window.sessionStorage, {
      q: typed,
      status,
      missing,
      featureSet,
      expanded: [...expanded],
    });
  }, [load, typed, status, missing, featureSet, expanded]);

  const countText = (n: number): string =>
    tree?.complete === false && n > 0 ? t('at-least', { n }) : String(n);

  /** A change was saved: read the tree again; the details of the picked category are read again. */
  function changed(
    message?: string,
    focusId?: string,
    open?: { readonly id: string; readonly name: string },
  ) {
    setNote(message ?? null);
    setOpened(open ?? null);
    setUndo(null);
    focusAfter.current = focusId ?? selectedId;
    setVersion((n) => n + 1);
    void fetchTree();
  }
  /** A category was added: read the tree again, open its parent and pick it. */
  function created(id: string, parentId: string | null) {
    if (parentId !== null) setOpen(parentId, true);
    choose(id);
    changed(t('toolbar.note-add'), id);
  }
  async function reorder(
    id: string,
    to: ReorderTo,
    note?: string,
    undoing = false,
  ): Promise<'done' | 'note-refused'> {
    const row = indexed.byId.get(id);
    const before = placeOf(rows, id);
    const answer = await move.run<WriteWrap>('POST', `${API_CATEGORIES}/${id}/reorder`, {
      ...to,
      treeVersion: tree?.treeVersion ?? 0,
      ...(note === undefined ? {} : { note }),
    });
    // A refused note stays in the note dialog, on its field, so it can be written again.
    if (!answer.ok && note !== undefined && answer.problem?.fields['note'] !== undefined) {
      move.clear();
      return 'note-refused';
    }
    setReordering(null);
    // A refusal stays in view with a button to read again; reading at once would clear it.
    if (answer.ok) {
      sentForReview(answer.body);
      const name = row === undefined ? '' : nameOf(row, pageLocale);
      const message = undoing
        ? t('toolbar.undone')
        : 'direction' in to
          ? t(to.direction === 'up' ? 'toolbar.note-up' : 'toolbar.note-down')
          : t('toolbar.note-placed', {
              name,
              n: to.index + 1,
              total: before?.total ?? to.index + 1,
            });
      changed(message, id);
      // Undo puts it back to the place it came from; undoing is not itself undone.
      if (!undoing && before !== null) setUndo({ id, name, index: before.index, after: null });
    }
    return 'done';
  }
  function askReorder(id: string, to: ReorderTo, undoing = false) {
    if (tree?.review?.reviewed === true) setReordering({ id, to, undoing });
    else void reorder(id, to, undefined, undoing);
  }
  const stepOf = (id: string, direction: 'up' | 'down') => askReorder(id, { direction });
  function dropped(id: string, overId: string) {
    const index = dropIndex(rows, id, overId);
    if (index !== null) askReorder(id, { index });
  }
  // The tree version the last move made, taken once the tree has been read again.
  useEffect(() => {
    if (load === 'ready' && tree !== null && undo !== null && undo.after === null) {
      setUndo({ ...undo, after: tree.treeVersion });
    }
  }, [load, tree, undo]);
  function pick(id: string) {
    if (typeof window.matchMedia === 'function' && !window.matchMedia(WIDE).matches) {
      router.push(`${CATEGORIES_PATH}/${id}`);
      return;
    }
    choose(id);
  }
  function setOpen(id: string, open: boolean) {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
  }
  function openSiblings(id: string) {
    const { byId, children } = indexOf(rows);
    const parent = byId.get(id)?.parentId ?? null;
    const branches = branchIds(rows);
    setExpanded((previous) => {
      const next = new Set(previous);
      for (const sibling of children.get(parent) ?? []) {
        if (branches.has(sibling.id)) next.add(sibling.id);
      }
      return next;
    });
  }

  if (load === 'loading' && tree === null) {
    return <DetailSkeleton label={t('loading')} slowLabel={tl('slow')} rows={6} title={false} />;
  }
  if (load === 'failed' || tree === null) {
    return (
      <LoadError
        className="flex flex-col items-start gap-3 rounded-lg border border-line bg-surface p-6"
        message={t('load-error')}
        retryLabel={tl('retry')}
        onRetry={() => void fetchTree()}
      />
    );
  }
  if (rows.length === 0 && !canEdit) return <EmptyState icon="layout" title={t('empty')} />;

  return (
    <div className="flex flex-col gap-4">
      <TreeHeaderActions canImport={canImport} canAdd={canEdit} onAdd={() => setAdding(true)} />
      {canEdit ? null : <Banner tone="info">{t('view-only')}</Banner>}
      {unknownPick ? <Banner tone="attention">{t('unknown-pick')}</Banner> : null}
      <CategoryProblemBanner problem={move.problem} />
      {move.problem?.reload === true ? (
        <div>
          <Button variant="secondary" onClick={() => changed()}>
            {t('toolbar.reload')}
          </Button>
        </div>
      ) : null}
      {tree.complete ? null : <Banner tone="info">{t('counts-partial')}</Banner>}
      <div className="flex min-h-5 flex-wrap items-center gap-x-3 gap-y-1 text-sm text-fg-muted">
        <p role="status" className="m-0">
          {note}
        </p>
        {note !== null && opened !== null ? (
          <a className="font-medium text-link underline" href={`${CATEGORIES_PATH}/${opened.id}`}>
            {t('toolbar.open-result', { name: opened.name })}
          </a>
        ) : null}
        {undo !== null && (undo.after === null || undo.after === tree.treeVersion) ? (
          <Button
            variant="secondary"
            disabled={move.pending}
            aria-label={t('toolbar.undo-label', { name: undo.name })}
            onClick={() => askReorder(undo.id, { index: undo.index }, true)}
          >
            {t('toolbar.undo')}
          </Button>
        ) : null}
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <section aria-label={t('tree-label')} className="flex flex-col gap-3 lg:col-span-2">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div role="search" aria-label={t('search-label')} className="w-full sm:w-72">
              <TextField
                name="search"
                type="search"
                label={t('search')}
                value={typed}
                autoComplete="off"
                onChange={(event) => setTyped(event.target.value)}
              />
            </div>
            <div className="w-full sm:w-48">
              <Select
                label={t('missing-label')}
                value={missing}
                options={[
                  { value: '', label: t('missing-none') },
                  ...tree.supportedLocales.map((locale) => ({
                    value: locale,
                    label: t('missing-option', {
                      language: languageName(locale, pageLocale),
                      count: missingByLocale[locale] ?? 0,
                    }),
                  })),
                ]}
                onChange={(event) => setMissing(event.target.value)}
              />
            </div>
            <div className="w-full sm:w-48">
              <Select
                label={t('status-label')}
                value={status}
                options={STATUS_FILTERS.map((value) => ({
                  value,
                  label: t(`filter.${value}`),
                }))}
                onChange={(event) => setStatus(event.target.value as StatusFilter)}
              />
            </div>
            {sets.length === 0 ? null : (
              <div className="w-full sm:w-48">
                <Select
                  label={t('feature-set-label')}
                  value={featureSet}
                  options={[
                    { value: '', label: t('feature-set-all') },
                    ...sets.map((row) => ({ value: row.id, label: row.code })),
                  ]}
                  onChange={(event) => setFeatureSet(event.target.value)}
                />
              </div>
            )}
          </div>
          {list.length === 0 ? (
            <EmptyState
              icon="layout"
              title={
                rows.length === 0
                  ? t('empty')
                  : q === ''
                    ? t('empty-status')
                    : t('empty-search', { q })
              }
            />
          ) : (
            <div className="rounded-lg border border-line bg-surface">
              <CategoryTree
                label={t('tree-label')}
                list={list}
                locale={pageLocale}
                selectedId={selectedId}
                countText={countText}
                onSelect={pick}
                onExpand={setOpen}
                onExpandSiblings={openSiblings}
                {...(canEdit
                  ? {
                      rowMenu: {
                        allowed: (row: CategoryRow) =>
                          row.status === 'active' || row.status === 'hidden',
                        edge: (id: string) => {
                          const row = indexed.byId.get(id);
                          // The API orders live siblings only; archived and merged ones do not count.
                          const siblings = (
                            indexed.children.get(row?.parentId ?? null) ?? []
                          ).filter(
                            (sibling) => sibling.status === 'active' || sibling.status === 'hidden',
                          );
                          return {
                            first: siblings[0]?.id === id,
                            last: siblings[siblings.length - 1]?.id === id,
                          };
                        },
                        onMove: stepOf,
                        busy: move.pending,
                      },
                      // A filter lists only part of a level, so the drop place would be unclear.
                      ...(isFiltering(filter)
                        ? {}
                        : {
                            drag: {
                              allowed: (row: CategoryRow) =>
                                row.status === 'active' || row.status === 'hidden',
                              onDrop: dropped,
                              total: (id: string) => placeOf(rows, id)?.total ?? 0,
                              placeOver: (id: string, overId: string) =>
                                dropIndex(rows, id, overId),
                            },
                          }),
                    }
                  : {})}
              />
            </div>
          )}
          {isFiltering(filter) ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="m-0 text-sm text-fg-muted">{t('filter-note')}</p>
              <Button
                variant="secondary"
                onClick={() => {
                  setTyped('');
                  setQ('');
                  setStatus('all');
                  setMissing('');
                  setFeatureSet('');
                }}
              >
                {t('clear-filters')}
              </Button>
            </div>
          ) : null}
        </section>
        <aside
          aria-label={t('details.label')}
          className="hidden rounded-lg border border-line bg-surface p-4 lg:sticky lg:top-4 lg:block lg:max-h-[calc(100vh-2rem)] lg:self-start lg:overflow-y-auto"
        >
          {selectedId === null ? (
            <p className="text-fg-muted">{t('details.pick')}</p>
          ) : (
            <CategorySummary
              key={`${selectedId}-${version}`}
              id={selectedId}
              tree={tree}
              canEdit={canEdit}
              canRestructure={canRestructure}
              canManageTax={canManageTax}
              csrfToken={csrfToken}
              storefrontOrigin={storefrontOrigin}
              onChanged={changed}
              onCreated={created}
            />
          )}
        </aside>
      </div>
      {reordering !== null ? (
        <ReviewNoteDialog
          title={
            'direction' in reordering.to
              ? t(reordering.to.direction === 'up' ? 'toolbar.move-up' : 'toolbar.move-down')
              : t('toolbar.reorder')
          }
          action={
            'direction' in reordering.to
              ? t(reordering.to.direction === 'up' ? 'toolbar.move-up' : 'toolbar.move-down')
              : t('toolbar.reorder')
          }
          pending={move.pending}
          onClose={() => setReordering(null)}
          onSubmit={(note) => reorder(reordering.id, reordering.to, note, reordering.undoing)}
        />
      ) : null}
      {adding ? (
        <CreateCategoryDialog
          reviewed={tree.review?.reviewed === true}
          parent={null}
          parentName={null}
          treeVersion={tree.treeVersion}
          supportedLocales={tree.supportedLocales}
          requiredLocales={tree.requiredLocales}
          csrfToken={csrfToken}
          onClose={() => setAdding(false)}
          onCreated={(id) => {
            setAdding(false);
            created(id, null);
          }}
          onReload={() => {
            setAdding(false);
            changed();
          }}
        />
      ) : null}
    </div>
  );
}
