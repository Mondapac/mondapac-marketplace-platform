'use client';

import {
  Banner,
  Button,
  ChoiceChips,
  EmptyState,
  SearchField,
  toast,
  type MenuItem,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { useEditorLeave } from '../../shared/form-save-bar.tsx';
import {
  ArchiveDialog,
  DeleteDialog,
  MergeDialog,
  MoveUnderDialog,
  UnmergeDialog,
} from './category-dialogs.tsx';
import { CategoryList } from './category-list.tsx';
import {
  API_CATEGORIES,
  CHIPS,
  chipCounts,
  dropPlan,
  edgesOf,
  errorKey,
  hasChildren,
  nameOf as nameIn,
  stepPlan,
  underPlan,
  visibleRows,
  type BlogCategory,
  type Chip,
  type Locales,
  type MoveResult,
  type TaxonomyRead,
} from './category-model.ts';
import { CategoryPanel } from './category-panel.tsx';

type Dialog = {
  readonly kind: 'move-under' | 'merge' | 'archive' | 'unmerge' | 'delete';
  readonly id: string;
} | null;
/** What the panel shows: a category, or a new one (with its parent when added under one). */
type Open =
  | { readonly kind: 'edit'; readonly id: string }
  | { readonly kind: 'new'; readonly parentId: string | null }
  | null;

const ALL = 'all';

/**
 * Blog › Categories: the two-level tree of the Market's blog categories. Drag (from 768 px) or the
 * row menu (Move up, Move down, Move under…) changes the order and the level; the row toggle
 * shows or hides a category at once with Undo; a click opens the edit panel beside the list.
 * Merged and archived categories are under their chips, with Undo merge, Restore and Delete.
 */
export function CategoriesTab({
  data,
  locales,
  canEdit,
  canUpload,
  csrfToken,
  onData,
  reload,
}: {
  readonly data: TaxonomyRead;
  readonly locales: Locales | null;
  readonly canEdit: boolean;
  readonly canUpload: boolean;
  readonly csrfToken: string;
  /** The categories as a write answered them. */
  readonly onData: (categories: readonly BlogCategory[]) => void;
  /** Reads the taxonomy again. */
  readonly reload: () => Promise<void>;
}) {
  const t = useTranslations('blog.categories');
  const locale = useLocale();
  const categories = data.categories;
  const defaultLocale = locales?.default ?? '';
  const [q, setQ] = useState('');
  const [chip, setChip] = useState<Chip | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [panelDirty, setPanelDirty] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');
  const opener = useRef<HTMLElement | null>(null);
  const leave = useEditorLeave(panelDirty, t('title'));
  const onDirtyChange = useCallback((dirty: boolean) => setPanelDirty(dirty), []);

  const byId = (id: string | null): BlogCategory | undefined =>
    id === null ? undefined : categories.find((category) => category.id === id);
  const nameOf = (category: BlogCategory): string => nameIn(category, locale, defaultLocale);
  const filtering = q.trim() !== '' || chip !== null;
  const rows = visibleRows(categories, q, chip, defaultLocale);
  const counts = chipCounts(categories, defaultLocale);
  const activeCount = categories.filter((category) => category.state === 'active').length;
  const selected = open?.kind === 'edit' ? (byId(open.id) ?? null) : null;

  function failed(status: number, code: string): string {
    if (status === 401) window.location.assign('/session-ended');
    return t(`error.${errorKey(status, code)}`);
  }

  /** Runs a write; the answer's category list (when it has one) replaces the list, else a read. */
  async function write<T>(
    method: 'POST' | 'PUT' | 'DELETE',
    path: string,
    body: unknown,
  ): Promise<{ ok: true; body: T } | { ok: false; message: string; key: string }> {
    setPending(true);
    const result = await callApi<T>(method, path, body, csrfToken);
    if (!result.ok) {
      setPending(false);
      const key = errorKey(result.failure.status, result.failure.code);
      // An out-of-date list: read it again so the next try starts from the truth.
      if (key === 'stale' || key === 'gone' || key === 'not-active') await reload();
      return { ok: false, message: failed(result.failure.status, result.failure.code), key };
    }
    const answer = result.body as { categories?: readonly BlogCategory[] } | null;
    if (answer !== null && Array.isArray(answer.categories)) onData(answer.categories);
    else await reload();
    setPending(false);
    return { ok: true, body: result.body };
  }

  function openPanel(next: Open, from: HTMLElement | null) {
    leave.confirm(() => {
      opener.current = from;
      setOpen(next);
    });
  }

  function closePanel() {
    leave.confirm(shutPanel);
  }

  function shutPanel() {
    setOpen(null);
    const back = opener.current;
    opener.current = null;
    requestAnimationFrame(() => {
      if (back?.isConnected === true) back.focus();
    });
  }

  async function move(id: string, result: MoveResult) {
    const category = byId(id);
    if (category === undefined) return;
    if (!result.ok) {
      if (result.reason === 'depth') {
        setError(null);
        toast.error(t('move.depth', { name: nameOf(category) }));
      }
      return;
    }
    const { plan } = result;
    setError(null);
    const done = await write<unknown>('POST', `${API_CATEGORIES}/reorder`, {
      parentId: plan.parentId,
      ids: plan.ids,
    });
    if (!done.ok) {
      setError(done.message);
      return;
    }
    const parent = byId(plan.parentId);
    const words =
      parent === undefined
        ? t('move.top', { name: nameOf(category), n: plan.position, total: plan.of })
        : t('move.under', {
            name: nameOf(category),
            parent: nameOf(parent),
            n: plan.position,
            total: plan.of,
          });
    setAnnounce(words);
  }

  async function setShown(category: BlogCategory, shown: boolean, undo = false) {
    setError(null);
    const done = await write<unknown>('PUT', `${API_CATEGORIES}/${category.id}/shown`, { shown });
    if (!done.ok) {
      setError(done.message);
      return;
    }
    const name = nameOf(category);
    if (undo) {
      toast.success(t(shown ? 'shown.back-on' : 'shown.back-off', { name }));
      return;
    }
    toast.success(t(shown ? 'shown.on' : 'shown.off', { name }), {
      id: `blog-category-shown-${category.id}`,
      action: { label: t('undo'), onClick: () => void setShown(category, !shown, true) },
    });
  }

  async function restore(category: BlogCategory) {
    setError(null);
    const done = await write<{ movedToTopLevel: boolean }>(
      'POST',
      `${API_CATEGORIES}/${category.id}/restore`,
      undefined,
    );
    if (!done.ok) {
      setError(done.message);
      return;
    }
    toast.success(
      t(done.body.movedToTopLevel ? 'restore.done-top' : 'restore.done', {
        name: nameOf(category),
      }),
    );
  }

  /** The dialog writes: each closes its dialog when it went through. */
  async function dialogWrite<T>(
    method: 'POST' | 'DELETE',
    path: string,
    body: unknown,
    after: (answer: T) => void,
  ) {
    setDialogError(null);
    const done = await write<T>(method, path, body);
    if (!done.ok) {
      setDialogError(done.message);
      return;
    }
    setDialog(null);
    after(done.body);
    // An open panel on a category that changed state shows its new state from the list.
  }

  function menuOf(category: BlogCategory): MenuItem[] {
    const busy = pending;
    if (category.state === 'merged') {
      return [
        {
          id: 'unmerge',
          label: t('menu.unmerge'),
          disabled: busy,
          onSelect: () => {
            setDialogError(null);
            setDialog({ kind: 'unmerge', id: category.id });
          },
        },
      ];
    }
    if (category.state === 'archived') {
      return [
        {
          id: 'restore',
          label: t('menu.restore'),
          disabled: busy,
          onSelect: () => void restore(category),
        },
        {
          id: 'delete',
          label: t('menu.delete'),
          tone: 'critical',
          disabled: busy || !category.deletable,
          ...(category.deletable ? {} : { reason: t('menu.delete-in-use') }),
          onSelect: () => {
            setDialogError(null);
            setDialog({ kind: 'delete', id: category.id });
          },
        },
      ];
    }
    const edges = edgesOf(categories, category.id);
    const top = category.parentId === null;
    const subs = hasChildren(categories, category.id);
    return [
      {
        id: 'edit',
        label: t('menu.edit'),
        onSelect: () => openPanel({ kind: 'edit', id: category.id }, null),
      },
      ...(top
        ? [
            {
              id: 'add-sub',
              label: t('menu.add-sub'),
              disabled: locales === null,
              onSelect: () => openPanel({ kind: 'new', parentId: category.id }, null),
            },
          ]
        : []),
      {
        id: 'up',
        label: t('menu.up'),
        disabled: busy || edges.first,
        onSelect: () => void move(category.id, stepPlan(categories, category.id, 'up')),
      },
      {
        id: 'down',
        label: t('menu.down'),
        disabled: busy || edges.last,
        onSelect: () => void move(category.id, stepPlan(categories, category.id, 'down')),
      },
      {
        id: 'move-under',
        label: t('menu.move-under'),
        disabled: busy,
        onSelect: () => {
          setDialogError(null);
          setDialog({ kind: 'move-under', id: category.id });
        },
      },
      {
        id: 'merge',
        label: t('menu.merge'),
        disabled: busy,
        onSelect: () => {
          setDialogError(null);
          setDialog({ kind: 'merge', id: category.id });
        },
      },
      {
        id: 'archive',
        label: t('menu.archive'),
        disabled: busy,
        ...(subs ? { reason: t('menu.archive-subs') } : {}),
        onSelect: () => {
          setDialogError(null);
          setDialog({ kind: 'archive', id: category.id });
        },
      },
      {
        id: 'delete',
        label: t('menu.delete'),
        tone: 'critical',
        disabled: busy || !category.deletable,
        ...(category.deletable ? {} : { reason: t('menu.delete-in-use') }),
        onSelect: () => {
          setDialogError(null);
          setDialog({ kind: 'delete', id: category.id });
        },
      },
    ];
  }

  const dialogCategory = dialog === null ? undefined : byId(dialog.id);
  const chipOptions = [
    { value: ALL, label: t('chip.all', { n: activeCount }) },
    ...CHIPS.map((each) => ({ value: each, label: t(`chip.${each}`, { n: counts[each] }) })),
  ];

  return (
    <div
      className={`grid gap-4 ${open === null ? '' : 'lg:grid-cols-[minmax(0,1fr)_minmax(22rem,28rem)]'}`}
    >
      <section
        aria-labelledby="blog-categories-title"
        className="flex min-w-0 flex-col gap-4 rounded-lg border border-line bg-surface p-4"
      >
        <h2 id="blog-categories-title" className="sr-only">
          {t('title')}
        </h2>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-48 flex-1">
            <SearchField
              label={t('search')}
              placeholder={t('search')}
              value={q}
              onChange={(event) => setQ(event.target.value)}
            />
          </div>
          {canEdit ? (
            <Button
              disabled={locales === null}
              onClick={(event) => openPanel({ kind: 'new', parentId: null }, event.currentTarget)}
            >
              {t('add')}
            </Button>
          ) : null}
        </div>
        <ChoiceChips
          label={t('chip.label')}
          value={chip ?? ALL}
          options={chipOptions}
          onChange={(value) => setChip(value === ALL ? null : (value as Chip))}
        />
        {locales === null ? <Banner tone="attention">{t('no-locales')}</Banner> : null}
        {!canEdit ? <Banner tone="info">{t('read-only')}</Banner> : null}
        {error === null ? null : <Banner tone="critical">{error}</Banner>}
        <p className="m-0 text-sm text-fg-muted">
          {chip === 'merged' || chip === 'archived' || !canEdit ? (
            t('count', { n: rows.length })
          ) : filtering ? (
            t('drag.off', { n: rows.length })
          ) : (
            <>
              <span className="hidden md:inline">{t('drag.hint', { n: rows.length })}</span>
              <span className="md:hidden">
                {t('count', { n: rows.length })} · {t('drag.phone')}
              </span>
            </>
          )}
        </p>
        {rows.length === 0 ? (
          <EmptyState
            icon="tag"
            size="compact"
            title={filtering ? t('empty-filtered') : t('empty')}
          />
        ) : (
          <>
            <div
              aria-hidden="true"
              className="hidden items-center gap-2 border-b border-line pb-2 text-sm font-medium text-fg-muted md:flex"
            >
              <span className="w-8 shrink-0" />
              <span className="grid flex-1 grid-cols-[minmax(0,1fr)_4rem_4rem] gap-3 px-1">
                <span>{t('column.name')}</span>
                <span className="text-end rtl:text-start">{t('column.live')}</span>
                <span className="text-end rtl:text-start">{t('column.all')}</span>
              </span>
              <span className="w-28 shrink-0 text-center">{t('column.shown')}</span>
              <span className="w-11 shrink-0" />
            </div>
            <CategoryList
              rows={rows}
              selectedId={selected?.id ?? null}
              nameOf={nameOf}
              parentNameOf={(category) => {
                const parent = byId(category.parentId);
                return parent === undefined ? null : nameOf(parent);
              }}
              mergedIntoNameOf={(category) => {
                const target = byId(category.mergedIntoId);
                return target === undefined ? null : nameOf(target);
              }}
              canEdit={canEdit}
              busy={pending}
              {...(canEdit && !filtering
                ? {
                    drag: {
                      onDrop: (id: string, overId: string, placement) =>
                        void move(id, dropPlan(categories, id, overId, placement)),
                      refused: (id: string, overId: string, placement) => {
                        const result = dropPlan(categories, id, overId, placement);
                        return !result.ok && result.reason === 'depth';
                      },
                    },
                  }
                : {})}
              onOpen={(id, from) => openPanel({ kind: 'edit', id }, from)}
              onShown={(category, shown) => void setShown(category, shown)}
              menuOf={menuOf}
            />
          </>
        )}
        <p role="status" aria-live="polite" className="sr-only">
          {announce}
        </p>
      </section>
      {open !== null && locales !== null && (open.kind === 'new' || selected !== null) ? (
        <CategoryPanel
          key={open.kind === 'new' ? `new-${open.parentId ?? ''}` : open.id}
          category={selected}
          newParentId={open.kind === 'new' ? open.parentId : null}
          categories={categories}
          locales={locales}
          canEdit={canEdit}
          canUpload={canUpload}
          csrfToken={csrfToken}
          nameOf={nameOf}
          onDirtyChange={onDirtyChange}
          onSaved={(saved, created) => {
            toast.success(t(created ? 'saved-new' : 'saved', { name: nameOf(saved) }));
            if (created) setOpen({ kind: 'edit', id: saved.id });
            void reload();
          }}
          onStale={() => void reload()}
          onClose={closePanel}
          onDiscardNew={shutPanel}
        />
      ) : null}
      {dialog?.kind === 'move-under' && dialogCategory !== undefined ? (
        <MoveUnderDialog
          category={dialogCategory}
          categories={categories}
          nameOf={nameOf}
          pending={pending}
          error={dialogError}
          onMove={(parentId) => {
            const plan = underPlan(categories, dialogCategory.id, parentId);
            setDialog(null);
            void move(dialogCategory.id, plan);
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'merge' && dialogCategory !== undefined ? (
        <MergeDialog
          category={dialogCategory}
          categories={categories}
          nameOf={nameOf}
          pending={pending}
          error={dialogError}
          onMerge={(targetId) =>
            void dialogWrite<BlogCategory>(
              'POST',
              `${API_CATEGORIES}/merge`,
              { targetId, sourceIds: [dialogCategory.id] },
              (target) => {
                toast.success(
                  t('merge.done', { name: nameOf(dialogCategory), target: nameOf(target) }),
                );
                if (open?.kind === 'edit' && open.id === dialogCategory.id) setOpen(null);
                void reload();
              },
            )
          }
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'archive' && dialogCategory !== undefined ? (
        <ArchiveDialog
          category={dialogCategory}
          categories={categories}
          nameOf={nameOf}
          pending={pending}
          error={dialogError}
          onArchive={() =>
            void dialogWrite<unknown>(
              'POST',
              `${API_CATEGORIES}/${dialogCategory.id}/archive`,
              undefined,
              () => {
                toast.success(t('archive.done', { name: nameOf(dialogCategory) }), {
                  action: { label: t('undo'), onClick: () => void restore(dialogCategory) },
                });
                if (open?.kind === 'edit' && open.id === dialogCategory.id) setOpen(null);
              },
            )
          }
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'unmerge' && dialogCategory !== undefined ? (
        <UnmergeDialog
          category={dialogCategory}
          targetName={(() => {
            const target = byId(dialogCategory.mergedIntoId);
            return target === undefined ? '' : nameOf(target);
          })()}
          nameOf={nameOf}
          pending={pending}
          error={dialogError}
          onUnmerge={() =>
            void dialogWrite<{ draftsSavedSinceMerge: number; movedToTopLevel: boolean }>(
              'POST',
              `${API_CATEGORIES}/${dialogCategory.id}/unmerge`,
              undefined,
              (answer) => {
                toast.success(t('unmerge.done', { name: nameOf(dialogCategory) }), {
                  ...(answer.draftsSavedSinceMerge > 0 || answer.movedToTopLevel
                    ? {
                        description: [
                          answer.draftsSavedSinceMerge > 0
                            ? t('unmerge.drafts', { n: answer.draftsSavedSinceMerge })
                            : '',
                          answer.movedToTopLevel ? t('unmerge.top') : '',
                        ]
                          .filter((line) => line !== '')
                          .join(' '),
                      }
                    : {}),
                });
              },
            )
          }
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'delete' && dialogCategory !== undefined ? (
        <DeleteDialog
          category={dialogCategory}
          nameOf={nameOf}
          pending={pending}
          error={dialogError}
          onDelete={() =>
            void dialogWrite<unknown>(
              'DELETE',
              `${API_CATEGORIES}/${dialogCategory.id}`,
              undefined,
              () => {
                toast.success(t('delete.done', { name: nameOf(dialogCategory) }));
                if (open?.kind === 'edit' && open.id === dialogCategory.id) setOpen(null);
                void reload();
              },
            )
          }
          onClose={() => setDialog(null)}
        />
      ) : null}
      {leave.dialog}
    </div>
  );
}
