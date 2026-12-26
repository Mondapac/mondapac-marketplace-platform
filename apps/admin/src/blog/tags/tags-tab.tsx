'use client';

import { Badge, Button, toast, type MenuItem, type SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useMemo, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { useEditorLeave } from '../../shared/form-save-bar.tsx';
import { shortInstantInZone } from '../../shared/format.ts';
import { languageName, listText, partsText } from '../../shared/intl.ts';
import { PagedSuperList } from '../../shared/paged-list/paged-super-list.tsx';
import type {
  ListPagingMode,
  PagedAnswer,
  PagedFilterField,
  PagedListConfig,
} from '../../shared/paged-list/types.ts';
import { BulkDeleteDialog, DeleteDialog, MergeDialog, UnmergeDialog } from './tag-dialogs.tsx';
import {
  API_TAGS,
  TAGS_SAVED_KEY,
  TAG_BATCH_MAX,
  TAG_MERGE_MAX,
  TAG_SEARCH_MAX,
  TAG_TABS,
  USE_FILTERS,
  VISIBILITY_FILTERS,
  deletePlan,
  errorKey,
  mergeable,
  tagAddress,
  type AdminTag,
  type Locales,
  type Skipped,
  type TagListAnswer,
} from './tag-model.ts';
import { TagPanel } from './tag-panel.tsx';

type Dialog =
  | { readonly kind: 'merge'; readonly rows: readonly AdminTag[] }
  | { readonly kind: 'merge-into' | 'unmerge' | 'delete'; readonly tag: AdminTag }
  | { readonly kind: 'bulk-delete'; readonly rows: readonly AdminTag[] }
  | null;
/** What the panel shows: a tag of the list (or one opened from "Use Lamb instead"), or a new one. */
type Open = { readonly kind: 'edit'; readonly tag: AdminTag } | { readonly kind: 'new' } | null;

/**
 * Blog › Tags: the Market's tags as a super list (blog upgrade PR 2.2). Tabs are the chips of the
 * API with their counts (All, Not on any post, Can be deleted, Missing translation, Hidden,
 * Merged); search by any language's name or the address; the filter panel (Shown on site, Used by
 * posts, Missing a language), sort (name, posts, last used), column picker, saved personal and
 * shared filters, row selection with the bulk Merge, Hide, Show, Delete (deletable tags only, the
 * rest named as skipped) and Export, page numbers or Previous and next following the Market's List
 * paging setting, and the phone cards. A click opens the edit panel beside the list.
 */
export function TagsTab({
  paging,
  accountId,
  marketId,
  zone,
  canEdit,
  csrfToken,
}: {
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  /** The IANA zone of the list's times (ADR-0005). */
  readonly zone: string;
  /** `blog.taxonomy.edit`: add, rename, hide, merge and delete tags. */
  readonly canEdit: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('blog.tags');
  const tl = useTranslations('blog.tags.list');
  const locale = useLocale();
  const [locales, setLocales] = useState<Locales | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [open, setOpen] = useState<Open>(null);
  const [panelDirty, setPanelDirty] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const leave = useEditorLeave(panelDirty, t('title'));
  const onDirtyChange = useCallback((dirty: boolean) => setPanelDirty(dirty), []);
  const refresh = useCallback(() => setRefreshKey((key) => key + 1), []);

  const failed = useCallback(
    (status: number, code: string): string => {
      if (status === 401) window.location.assign('/session-ended');
      return t(`error.${errorKey(status, code)}`);
    },
    [t],
  );

  const openPanel = useCallback(
    (next: Open) => {
      leave.confirm(() => {
        opener.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setOpen(next);
      });
    },
    [leave],
  );

  function closePanel() {
    leave.confirm(() => {
      setOpen(null);
      const back = opener.current;
      opener.current = null;
      requestAnimationFrame(() => {
        if (back?.isConnected === true) back.focus();
      });
    });
  }

  /** Opens another tag in the panel ("Use Lamb instead"), read by its id. */
  const openById = useCallback(
    async (id: string) => {
      const result = await callApi<AdminTag>('GET', `${API_TAGS}/${id}`);
      if (!result.ok) {
        toast.error(failed(result.failure.status, result.failure.code));
        return;
      }
      setOpen({ kind: 'edit', tag: result.body });
    },
    [failed],
  );

  /** Hide or show tags at once; the toast offers Undo and names what was skipped. */
  const setHidden = useCallback(
    async (rows: readonly AdminTag[], hidden: boolean, undo = false) => {
      const ids = rows.map((row) => row.id).slice(0, TAG_BATCH_MAX);
      const result = await callApi<{
        readonly changed: readonly string[];
        readonly skipped: readonly Skipped[];
      }>('POST', `${API_TAGS}/hidden`, { ids, hidden }, csrfToken);
      if (!result.ok) {
        toast.error(failed(result.failure.status, result.failure.code));
        return;
      }
      refresh();
      // The open panel shows the new state, so its next save does not send the old one back.
      setOpen((was) =>
        was?.kind === 'edit' && result.body.changed.includes(was.tag.id)
          ? { kind: 'edit', tag: { ...was.tag, hidden } }
          : was,
      );
      const changed = rows.filter((row) => result.body.changed.includes(row.id));
      const skipped = rows.filter((row) => result.body.skipped.some((s) => s.id === row.id));
      const words =
        changed.length === 1
          ? t(hidden ? 'hide.one' : 'hide.show-one', { name: changed[0]!.name })
          : t(hidden ? 'hide.many' : 'hide.show-many', { n: changed.length });
      const skippedLine =
        skipped.length === 0
          ? undefined
          : t('hide.skipped', {
              names: listText(
                skipped.map((row) => row.name),
                locale,
              ),
            });
      if (undo) {
        toast.success(words, skippedLine === undefined ? {} : { description: skippedLine });
        return;
      }
      toast.success(words, {
        id: `blog-tags-hidden-${refreshKey}`,
        ...(skippedLine === undefined ? {} : { description: skippedLine }),
        ...(changed.length === 0
          ? {}
          : {
              action: {
                label: t('undo'),
                onClick: () => void setHidden(changed, !hidden, true),
              },
            }),
      });
    },
    [csrfToken, failed, refresh, refreshKey, t],
  );

  /** A dialog's write: closes the dialog when it went through. */
  async function dialogWrite<T>(
    method: 'POST' | 'DELETE',
    path: string,
    body: unknown,
    after: (answer: T) => void,
  ) {
    setDialogError(null);
    setPending(true);
    const result = await callApi<T>(method, path, body, csrfToken);
    setPending(false);
    if (!result.ok) {
      const key = errorKey(result.failure.status, result.failure.code);
      setDialogError(failed(result.failure.status, result.failure.code));
      if (key === 'gone' || key === 'not-active') refresh();
      return;
    }
    setDialog(null);
    after(result.body);
    refresh();
  }

  const closeIfOpen = (ids: readonly string[]) => {
    if (open?.kind === 'edit' && ids.includes(open.tag.id)) setOpen(null);
  };

  const rowActions = useCallback(
    (row: AdminTag): readonly MenuItem[] => {
      const items: MenuItem[] = [
        {
          id: 'open',
          label: t(canEdit && row.state === 'active' ? 'menu.edit' : 'menu.view'),
          onSelect: () => openPanel({ kind: 'edit', tag: row }),
        },
      ];
      if (!canEdit) return items;
      if (row.state === 'merged') {
        items.push({
          id: 'unmerge',
          label: t('menu.unmerge'),
          onSelect: () => {
            setDialogError(null);
            setDialog({ kind: 'unmerge', tag: row });
          },
        });
        return items;
      }
      items.push(
        {
          id: 'hidden',
          label: t(row.hidden ? 'menu.show' : 'menu.hide'),
          onSelect: () => void setHidden([row], !row.hidden),
        },
        {
          id: 'merge',
          label: t('menu.merge'),
          onSelect: () => {
            setDialogError(null);
            setDialog({ kind: 'merge-into', tag: row });
          },
        },
        {
          id: 'delete',
          label: t('menu.delete'),
          tone: 'critical',
          disabled: !row.deletable,
          ...(row.deletable ? {} : { reason: t('menu.delete-in-use') }),
          onSelect: () => {
            setDialogError(null);
            setDialog({ kind: 'delete', tag: row });
          },
        },
      );
      return items;
    },
    [t, canEdit, openPanel, setHidden],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<AdminTag> => {
      switch (id) {
        case 'tag':
          return {
            id,
            header,
            primary: true,
            cell: (row) => (
              <span className="flex min-w-0 flex-col gap-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold wrap-anywhere">
                    <bdi>{row.name}</bdi>
                  </span>
                  {row.state === 'merged' ? (
                    <Badge tone="neutral">
                      {row.mergedIntoName === null
                        ? t('badge.merged')
                        : t('badge.merged-into', { name: row.mergedIntoName })}
                    </Badge>
                  ) : null}
                  {row.hidden && row.state === 'active' ? (
                    <Badge tone="attention">{t('badge.hidden')}</Badge>
                  ) : null}
                  {row.notOnAnyPost && row.state === 'active' ? (
                    <Badge tone="neutral">{t('badge.unused')}</Badge>
                  ) : null}
                  {row.similarTo ? (
                    <Badge tone="info">{t('badge.similar', { name: row.similarTo.name })}</Badge>
                  ) : null}
                </span>
                <span className="text-sm text-fg-muted wrap-anywhere">
                  <bdi dir="ltr">{tagAddress(row.slug)}</bdi>
                </span>
              </span>
            ),
          };
        case 'posts':
          return { id, header, numeric: true, cell: (row) => String(row.counts.all) };
        case 'live':
          return { id, header, numeric: true, cell: (row) => String(row.counts.live) };
        case 'languages':
          return {
            id,
            header,
            cell: (row) => (
              <span className="flex flex-col">
                <span>
                  {partsText(
                    Object.keys(row.names).map((code) => languageName(code, locale)),
                    locale,
                  )}
                </span>
                {row.missingLocales.length > 0 ? (
                  <span className="text-sm text-fg-muted">
                    {tl('missing', {
                      codes: listText(
                        row.missingLocales.map((code) => languageName(code, locale)),
                        locale,
                      ),
                    })}
                  </span>
                ) : null}
              </span>
            ),
          };
        case 'deletable':
          return {
            id,
            header,
            cell: (row) => tl(row.deletable ? 'yes' : 'no'),
          };
        default:
          return {
            id,
            header,
            cell: (row) =>
              row.lastUsedAt === null
                ? t('never')
                : shortInstantInZone(row.lastUsedAt, locale, zone),
          };
      }
    },
    [t, tl, locale, zone],
  );

  const config: PagedListConfig<AdminTag> = useMemo(
    () => ({
      ns: 'blog.tags.list',
      endpoint: API_TAGS,
      exportEndpoint: `${API_TAGS}/export`,
      exportName: 'blog-tags',
      exportKeepsSort: true,
      rowId: (row) => row.id,
      rowName: (row) => row.name,
      tabs: [...TAG_TABS],
      tabParam: 'filter',
      search: { max: TAG_SEARCH_MAX },
      sorts: [
        {
          id: 'name',
          orders: [tl('sort.az.first'), tl('sort.az.second')],
          defaultDirection: 'asc',
        },
        {
          id: 'posts',
          orders: [tl('sort.count.first'), tl('sort.count.second')],
          defaultDirection: 'desc',
        },
        {
          id: 'last-used',
          orders: [tl('sort.date.first'), tl('sort.date.second')],
          defaultDirection: 'desc',
        },
      ],
      defaultSort: 'name',
      fixedColumns: ['tag'],
      optionalColumns: ['posts', 'live', 'languages', 'last-used', 'deletable'],
      defaultColumns: ['posts', 'languages', 'last-used'],
      columnDefs,
      rowActions,
      rowLink: { open: (row: AdminTag) => () => openPanel({ kind: 'edit', tag: row }) },
      bulk: canEdit
        ? [
            {
              id: 'merge',
              label: tl('bulk.merge'),
              disabled: (rows: readonly AdminTag[]) => {
                const active = mergeable(rows).length;
                return active < 2 || active > TAG_MERGE_MAX + 1;
              },
              run: (rows: readonly AdminTag[]) => {
                setDialogError(null);
                setDialog({ kind: 'merge', rows: mergeable(rows) });
              },
            },
            {
              id: 'hide',
              label: tl('bulk.hide'),
              disabled: (rows: readonly AdminTag[]) =>
                !rows.some((row) => row.state === 'active' && !row.hidden),
              run: (rows: readonly AdminTag[]) =>
                void setHidden(
                  rows.filter((row) => row.state === 'active'),
                  true,
                ),
            },
            {
              id: 'show',
              label: tl('bulk.show'),
              disabled: (rows: readonly AdminTag[]) =>
                !rows.some((row) => row.state === 'active' && row.hidden),
              run: (rows: readonly AdminTag[]) =>
                void setHidden(
                  rows.filter((row) => row.state === 'active'),
                  false,
                ),
            },
            {
              id: 'delete',
              label: tl('bulk.delete'),
              disabled: (rows: readonly AdminTag[]) => deletePlan(rows).deleting.length === 0,
              run: (rows: readonly AdminTag[]) => {
                setDialogError(null);
                setDialog({ kind: 'bulk-delete', rows });
              },
            },
          ]
        : [],
      icon: 'search',
      ...(canEdit
        ? {
            emptyAction: (
              <Button onClick={() => openPanel({ kind: 'new' })} disabled={locales === null}>
                {t('add')}
              </Button>
            ),
          }
        : {}),
      savedKey: TAGS_SAVED_KEY,
    }),
    [tl, t, columnDefs, rowActions, canEdit, openPanel, setHidden, locales],
  );

  const fields: readonly PagedFilterField[] = useMemo(
    () => [
      {
        id: 'visibility',
        label: tl('filter.name.visibility'),
        options: VISIBILITY_FILTERS.map((value) => ({
          value,
          label: tl(`filter.visibility.${value}`),
        })),
      },
      {
        id: 'use',
        label: tl('filter.name.use'),
        options: USE_FILTERS.map((value) => ({ value, label: tl(`filter.use.${value}`) })),
      },
      ...(locales !== null && locales.supported.length > 1
        ? [
            {
              id: 'missing',
              label: tl('filter.name.missing'),
              options: locales.supported
                .filter((code) => code !== locales.default)
                .map((code) => ({ value: code, label: languageName(code, locale) })),
            },
          ]
        : []),
    ],
    [tl, locales],
  );

  // The tab counts follow the search's sibling filters (not the tab or page): one small read.
  const loadCounts = useCallback(async (filters: Readonly<Record<string, string>>) => {
    const params = new URLSearchParams();
    for (const key of ['visibility', 'use', 'missing']) {
      const value = filters[key];
      if (value !== undefined) params.set(key, value);
    }
    params.set('pageSize', '1');
    const result = await callApi<TagListAnswer>('GET', `${API_TAGS}?${params.toString()}`);
    if (!result.ok) return null;
    const { chips } = result.body;
    return Object.fromEntries(
      TAG_TABS.flatMap((tab) => (chips[tab] === undefined ? [] : [[tab, chips[tab]] as const])),
    );
  }, []);

  const onAnswer = useCallback((answer: PagedAnswer<AdminTag>) => {
    const read = (answer as unknown as TagListAnswer).locales;
    if (read !== undefined) {
      setLocales((current) =>
        current !== null &&
        current.default === read.default &&
        current.supported.join() === read.supported.join()
          ? current
          : read,
      );
    }
  }, []);

  const heading = canEdit ? (
    <Button disabled={locales === null} onClick={() => openPanel({ kind: 'new' })}>
      {t('add')}
    </Button>
  ) : null;

  const dialogs = (
    <>
      {dialog?.kind === 'merge' || dialog?.kind === 'merge-into' ? (
        <MergeDialog
          sources={dialog.kind === 'merge' ? dialog.rows : [dialog.tag]}
          into={dialog.kind === 'merge-into' ? dialog.tag : null}
          pending={pending}
          error={dialogError}
          onMerge={(target, sources) =>
            void dialogWrite<AdminTag>(
              'POST',
              `${API_TAGS}/merge`,
              { targetId: target.id, sourceIds: sources.map((tag) => tag.id) },
              () => {
                toast.success(
                  sources.length === 1
                    ? t('merge.done-one', { name: sources[0]!.name, target: target.name })
                    : t('merge.done', { n: sources.length, target: target.name }),
                );
                closeIfOpen(sources.map((tag) => tag.id));
              },
            )
          }
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'unmerge' ? (
        <UnmergeDialog
          tag={dialog.tag}
          pending={pending}
          error={dialogError}
          onUnmerge={() =>
            void dialogWrite<{ readonly tag: AdminTag; readonly draftsSavedSinceMerge: number }>(
              'POST',
              `${API_TAGS}/${dialog.tag.id}/unmerge`,
              undefined,
              (answer) => {
                toast.success(t('unmerge.done', { name: dialog.tag.name }), {
                  ...(answer.draftsSavedSinceMerge > 0
                    ? { description: t('unmerge.drafts', { n: answer.draftsSavedSinceMerge }) }
                    : {}),
                });
                if (open?.kind === 'edit' && open.tag.id === dialog.tag.id) {
                  setOpen({ kind: 'edit', tag: answer.tag });
                }
              },
            )
          }
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'delete' ? (
        <DeleteDialog
          tag={dialog.tag}
          pending={pending}
          error={dialogError}
          onDelete={() =>
            void dialogWrite<unknown>('DELETE', `${API_TAGS}/${dialog.tag.id}`, undefined, () => {
              toast.success(t('delete.done', { name: dialog.tag.name }));
              closeIfOpen([dialog.tag.id]);
            })
          }
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'bulk-delete' ? (
        <BulkDeleteDialog
          rows={dialog.rows}
          pending={pending}
          error={dialogError}
          onDelete={(deleting) =>
            void dialogWrite<{
              readonly deleted: readonly string[];
              readonly skipped: readonly Skipped[];
            }>('POST', `${API_TAGS}/delete`, { ids: deleting.map((tag) => tag.id) }, (answer) => {
              // Skipped: the ones not offered (used by posts) and any the server refused now.
              const skipped = dialog.rows.filter((row) => !answer.deleted.includes(row.id));
              toast.success(
                t('bulk-delete.done', { n: answer.deleted.length }),
                skipped.length === 0
                  ? {}
                  : {
                      description: t('bulk-delete.done-skipped', {
                        names: listText(
                          skipped.map((row) => row.name),
                          locale,
                        ),
                      }),
                    },
              );
              closeIfOpen(answer.deleted);
            })
          }
          onClose={() => setDialog(null)}
        />
      ) : null}
      {leave.dialog}
    </>
  );

  return (
    <div
      className={`grid gap-4 ${open === null ? '' : 'lg:grid-cols-[minmax(0,1fr)_minmax(22rem,28rem)]'}`}
    >
      <div className="min-w-0">
        <PagedSuperList
          config={config}
          paging={paging}
          accountId={accountId}
          marketId={marketId}
          fields={fields}
          loadCounts={loadCounts}
          csrfToken={csrfToken}
          refreshKey={refreshKey}
          onAnswer={onAnswer}
          heading={heading}
          embedded
          dialogs={dialogs}
        />
      </div>
      {open !== null && locales !== null ? (
        <TagPanel
          key={open.kind === 'new' ? 'new' : open.tag.id}
          tag={open.kind === 'new' ? null : open.tag}
          locales={locales}
          canEdit={canEdit}
          csrfToken={csrfToken}
          zone={zone}
          onDirtyChange={onDirtyChange}
          onSaved={(saved, created) => {
            toast.success(t(created ? 'saved-new' : 'saved', { name: saved.name }));
            setOpen({ kind: 'edit', tag: saved });
            refresh();
          }}
          onStale={refresh}
          onOpenTag={(id) => leave.confirm(() => void openById(id))}
          onUnmerge={(tag) => {
            setDialogError(null);
            setDialog({ kind: 'unmerge', tag });
          }}
          onClose={closePanel}
        />
      ) : null}
    </div>
  );
}
