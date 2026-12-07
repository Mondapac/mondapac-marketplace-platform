'use client';

import { Badge, type MenuItem, type SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useMemo } from 'react';
import { callApi } from '../api/client.ts';
import { shortInstantInZone } from '../shared/format.ts';
import { PagedSuperList } from '../shared/paged-list/paged-super-list.tsx';
import type {
  ListPagingMode,
  PagedFilterField,
  PagedListConfig,
} from '../shared/paged-list/types.ts';
import {
  BLOCKED_WORDS_PATH,
  BLOCKED_WORDS_SAVED_KEY,
  BLOCKED_WORD_VIEWS,
  categoryLabel,
  type BlockedWordAnswer,
  type BlockedWordCategory,
  type BlockedWordLanguage,
  type BlockedWordRow,
} from './types.ts';

export type BlockedWordDialog =
  | { readonly kind: 'move'; readonly rows: readonly BlockedWordRow[] }
  | { readonly kind: 'remove'; readonly rows: readonly BlockedWordRow[] };

/**
 * The blocked words of one language as a super list (design 6.3): a view each for Live, Removed and
 * All with its count, search over the word and its note, the Category and Source filters, sort, the
 * column picker, saved personal and shared filters, row selection with Remove and Change category
 * in bulk, export (CSV and XLSX), page numbers or Previous and next following the Market's "List
 * paging" setting, and the phone cards. The page owns the dialogs.
 */
export function BlockedWordsList({
  language,
  categories,
  paging,
  accountId,
  marketId,
  csrfToken,
  zone,
  canManage,
  onOpen,
  refreshKey,
  onAnswer,
  heading,
  dialogs,
}: {
  readonly language: BlockedWordLanguage;
  readonly categories: readonly BlockedWordCategory[];
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly csrfToken: string;
  readonly zone: string;
  readonly canManage: boolean;
  readonly onOpen: (dialog: BlockedWordDialog) => void;
  readonly refreshKey: number;
  readonly onAnswer?: (answer: BlockedWordAnswer) => void;
  readonly heading: React.ReactNode;
  readonly dialogs: React.ReactNode;
}) {
  const tl = useTranslations('blocked-words.list');
  const locale = useLocale();
  const byId = useMemo(() => new Map(categories.map((each) => [each.id, each])), [categories]);

  const rowActions = useCallback(
    (row: BlockedWordRow): readonly MenuItem[] => {
      if (!canManage || row.removedAt !== null) return [];
      return [
        {
          id: 'move',
          label: tl('actions.move'),
          onSelect: () => onOpen({ kind: 'move', rows: [row] }),
        },
        {
          id: 'remove',
          label: tl('actions.remove'),
          onSelect: () => onOpen({ kind: 'remove', rows: [row] }),
        },
      ];
    },
    [tl, canManage, onOpen],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<BlockedWordRow> => {
      switch (id) {
        case 'word':
          return {
            id,
            header,
            primary: true,
            cell: (row) => (
              <span
                dir="auto"
                lang={language.code}
                className={`font-semibold wrap-anywhere ${row.removedAt === null ? '' : 'text-fg-muted line-through'}`}
              >
                {row.word}
              </span>
            ),
          };
        case 'category': {
          return {
            id,
            header,
            corner: true,
            cell: (row) => {
              const category = byId.get(row.categoryId);
              return (
                <Badge tone={category?.archived === true ? 'neutral' : 'info'}>
                  {category === undefined ? tl('category-gone') : categoryLabel(category, locale)}
                </Badge>
              );
            },
          };
        }
        case 'source':
          return { id, header, cell: (row) => tl(`source.${row.source}`) };
        case 'note':
          return {
            id,
            header,
            cell: (row) => (
              <span className="block wrap-anywhere" dir="auto">
                {row.note ?? ''}
              </span>
            ),
          };
        case 'removed':
          return {
            id,
            header,
            cell: (row) =>
              row.removedAt === null ? '' : shortInstantInZone(row.removedAt, locale, zone),
          };
        default:
          return {
            id,
            header,
            cell: (row) => shortInstantInZone(row.addedAt, locale, zone),
          };
      }
    },
    [language.code, byId, tl, locale, zone],
  );

  const live = (rows: readonly BlockedWordRow[]) => rows.filter((row) => row.removedAt === null);

  const config: PagedListConfig<BlockedWordRow> = useMemo(
    () => ({
      ns: 'blocked-words.list',
      endpoint: BLOCKED_WORDS_PATH,
      exportEndpoint: `${BLOCKED_WORDS_PATH}/export`,
      exportName: `blocked-words-${language.code}`,
      exportKeepsSort: true,
      rowId: (row) => row.id,
      rowName: (row) => row.word,
      tabs: BLOCKED_WORD_VIEWS,
      tabParam: 'view',
      // The language goes with every request, the export and the counts too.
      tabParams: () => ({ language: language.code }),
      search: { max: 200 },
      sorts: [
        {
          id: 'word',
          orders: [tl('sort.az.first'), tl('sort.az.second')],
          defaultDirection: 'asc',
        },
        {
          id: 'added',
          orders: [tl('sort.date.first'), tl('sort.date.second')],
          defaultDirection: 'desc',
        },
        {
          id: 'category',
          orders: [tl('sort.az.first'), tl('sort.az.second')],
          defaultDirection: 'asc',
        },
      ],
      defaultSort: 'word',
      fixedColumns: ['word'],
      optionalColumns: ['category', 'source', 'note', 'added', 'removed'],
      defaultColumns: ['category', 'source', 'added'],
      columnDefs,
      rowActions,
      bulk: canManage
        ? [
            {
              id: 'move',
              label: tl('bulk.move'),
              run: (rows: readonly BlockedWordRow[]) => onOpen({ kind: 'move', rows: live(rows) }),
            },
            {
              id: 'remove',
              label: tl('bulk.remove'),
              run: (rows: readonly BlockedWordRow[]) =>
                onOpen({ kind: 'remove', rows: live(rows) }),
            },
          ]
        : [],
      icon: 'columns',
      savedKey: BLOCKED_WORDS_SAVED_KEY,
      savedViews: true,
    }),
    [tl, columnDefs, rowActions, canManage, onOpen, language.code],
  );

  const fields: readonly PagedFilterField[] = useMemo(
    () => [
      {
        id: 'category',
        label: tl('filter.name.category'),
        options: categories.map((each) => ({
          value: each.id,
          label: categoryLabel(each, locale) + (each.archived ? ` (${tl('filter.archived')})` : ''),
        })),
      },
      {
        id: 'source',
        label: tl('filter.name.source'),
        options: [
          { value: 'base', label: tl('source.base') },
          { value: 'admin', label: tl('source.admin') },
        ],
      },
    ],
    [tl, categories, locale],
  );

  // The tab counts follow the filters (not the tab, search or page).
  const loadCounts = useCallback(
    async (filters: Readonly<Record<string, string>>) => {
      const params = new URLSearchParams({ language: language.code });
      for (const key of ['category', 'source']) {
        const value = filters[key];
        if (value !== undefined) params.set(key, value);
      }
      const result = await callApi<{ readonly counts: Readonly<Record<string, number>> }>(
        'GET',
        `${BLOCKED_WORDS_PATH}/counts?${params.toString()}`,
      );
      return result.ok ? result.body.counts : null;
    },
    [language.code],
  );

  return (
    <PagedSuperList
      config={config}
      paging={paging}
      accountId={accountId}
      marketId={marketId}
      fields={fields}
      loadCounts={loadCounts}
      csrfToken={csrfToken}
      refreshKey={refreshKey}
      onAnswer={(answer) => onAnswer?.(answer as unknown as BlockedWordAnswer)}
      heading={heading}
      dialogs={dialogs}
    />
  );
}
