'use client';

import { Badge, type MenuItem, type SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useMemo } from 'react';
import { callApi } from '../api/client.ts';
import { partsText } from '../shared/intl.ts';
import { PagedSuperList } from '../shared/paged-list/paged-super-list.tsx';
import type {
  ListPagingMode,
  PagedFilterField,
  PagedListConfig,
} from '../shared/paged-list/types.ts';
import { shortInstantInZone } from '../shared/format.ts';
import { DraftMarks } from './draft-marks.tsx';
import { useRow, type RowStore } from './row-store.ts';
import { TranslationCell } from './translation-cell.tsx';
import {
  isPanelKind,
  isReadAlone,
  placeOf,
  TRANSLATIONS_PATH,
  TRANSLATIONS_SAVED_KEY,
  TRANSLATION_KINDS,
  TRANSLATION_VIEWS,
  type TranslationLanguage,
  type TranslationRow,
  type TranslationStatus,
} from './types.ts';

const TONE: Readonly<Record<TranslationStatus, 'neutral' | 'success' | 'attention' | 'info'>> = {
  missing: 'neutral',
  draft: 'neutral',
  reviewed: 'success',
  'needs-approval': 'attention',
  changed: 'attention',
  obsolete: 'neutral',
};

export type TranslationDialog =
  | {
      readonly kind: 'approve';
      readonly rows: readonly TranslationRow[];
      /** Chosen rows that are read one by one ({@link isReadAlone}): a bulk approval leaves them out. */
      readonly leftOut: number;
    }
  | { readonly kind: 'reviewed'; readonly rows: readonly TranslationRow[] };

function StatusBadge({ row, store }: { readonly row: TranslationRow; readonly store: RowStore }) {
  const t = useTranslations('translations.status');
  const current = useRow(store, row);
  const badge =
    current.aiDraft === null ? (
      <Badge tone={TONE[current.status]}>{t(current.status)}</Badge>
    ) : (
      <Badge tone="info">{t('ai-draft')}</Badge>
    );
  if (current.aiDraft === null && !current.newClaim && !current.needsHumanReview) return badge;
  return (
    <span className="flex min-w-0 flex-col items-start gap-1">
      {badge}
      {current.needsHumanReview ? <Badge tone="attention">{t('human-review')}</Badge> : null}
      {current.newClaim ? (
        <span className="text-sm text-attention-fg">{t('new-claim')}</span>
      ) : null}
      {current.aiDraft === null ? null : <DraftMarks marks={current.aiDraft} />}
    </span>
  );
}

function PlaceCell({ row }: { readonly row: TranslationRow }) {
  const t = useTranslations('translations.list');
  const locale = useLocale();
  const first = row.keys[0]?.key ?? row.id;
  const place = placeOf(first);
  const panel = isPanelKind(row.kind) ? (
    <span className="text-sm text-fg-muted">{t(`filter.kind.${row.kind}`)}</span>
  ) : null;
  if (row.areas.length > 1) {
    return (
      <span className="flex min-w-0 flex-col">
        <span className="font-semibold">{t('many-areas')}</span>
        {panel}
        <span className="text-sm text-fg-muted">{t('keys-count', { count: row.keys.length })}</span>
      </span>
    );
  }
  return (
    <span className="flex min-w-0 flex-col">
      <span className="font-semibold wrap-anywhere">
        {place.where === '' ? place.area : partsText([place.area, place.where], locale)}
      </span>
      {panel}
      {row.keys.length > 1 ? (
        <span className="text-sm text-fg-muted">{t('keys-count', { count: row.keys.length })}</span>
      ) : null}
    </span>
  );
}

/**
 * The translations of one language as a super list (design 6.3): a view per task with its count,
 * search, the texts that need human review, the area, Where, status, claim-word, placeholder, doubtful AI draft and unedited AI text filters, sort, column picker, saved
 * personal and shared filters, row selection with the bulk Approve (a text with a new claim word,
 * an AI draft and a text that needs two people are approved one by one), export (CSV and XLSX), page numbers or
 * Previous and Next following the Market's "List paging" setting, and the phone cards. The
 * translation is edited in its own cell; the page owns the dialogs.
 */
export function TranslationsList({
  language,
  areas,
  paging,
  accountId,
  marketId,
  csrfToken,
  zone,
  store,
  canEdit,
  canApprove,
  onOpen,
  refreshKey,
  onAnswer,
  heading,
  dialogs,
}: {
  readonly language: TranslationLanguage;
  /** The areas of the site, the mails, the pages and the panels, for the Area filter. */
  readonly areas: readonly string[];
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly csrfToken: string;
  readonly zone: string;
  /** What saves and approvals changed on the page, shared with the dialogs. */
  readonly store: RowStore;
  readonly canEdit: boolean;
  readonly canApprove: boolean;
  readonly onOpen: (dialog: TranslationDialog) => void;
  readonly refreshKey: number;
  /** Each good answer of the list (the areas for the filter come with it). */
  readonly onAnswer?: (answer: { readonly areas?: readonly string[] }) => void;
  readonly heading: React.ReactNode;
  readonly dialogs: React.ReactNode;
}) {
  const t = useTranslations('translations');
  const tl = useTranslations('translations.list');
  const locale = useLocale();

  const rowActions = useCallback(
    (row: TranslationRow): readonly MenuItem[] => {
      const items: MenuItem[] = [];
      const current = store.get(row.id);
      const approvable = current === undefined ? row.approvableByYou : current.approvableByYou;
      if (canApprove && approvable) {
        items.push({
          id: 'approve',
          label: tl('actions.approve'),
          onSelect: () => onOpen({ kind: 'approve', rows: [row], leftOut: 0 }),
        });
      }
      if (canApprove && (current ?? row).needsHumanReview) {
        items.push({
          id: 'reviewed',
          label: tl('actions.reviewed'),
          onSelect: () => onOpen({ kind: 'reviewed', rows: [{ ...row, ...current }] }),
        });
      }
      items.push({
        id: 'copy-key',
        label: tl('actions.copy-key', { count: row.keys.length }),
        onSelect: () => {
          void navigator.clipboard?.writeText(row.keys.map((key) => key.key).join('\n'));
        },
      });
      return items;
    },
    [tl, canApprove, onOpen, store],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<TranslationRow> => {
      switch (id) {
        case 'where':
          return { id, header, primary: true, cell: (row) => <PlaceCell row={row} /> };
        case 'english':
          return {
            id,
            header,
            cell: (row) => (
              <span dir="ltr" lang="en" className="block whitespace-pre-wrap wrap-anywhere">
                {row.english}
              </span>
            ),
          };
        case 'translation':
          return {
            id,
            header,
            cell: (row) => (
              <TranslationCell
                row={row}
                language={language.code}
                direction={language.direction}
                store={store}
                csrfToken={csrfToken}
                canEdit={canEdit}
              />
            ),
          };
        case 'uses':
          return { id, header, numeric: true, cell: (row) => row.uses };
        case 'status':
          return {
            id,
            header,
            corner: true,
            cell: (row) => <StatusBadge row={row} store={store} />,
          };
        case 'key':
          return {
            id,
            header,
            cell: (row) => (
              <code dir="ltr" className="block text-sm wrap-anywhere">
                {row.keys[0]?.key}
                {row.keys.length > 1 ? ` +${row.keys.length - 1}` : ''}
              </code>
            ),
          };
        default:
          return {
            id,
            header,
            cell: (row) =>
              row.updatedAt === null ? '' : shortInstantInZone(row.updatedAt, locale, zone),
          };
      }
    },
    [language.code, language.direction, store, csrfToken, canEdit, locale, zone],
  );

  const views = useMemo(
    () =>
      canApprove ? TRANSLATION_VIEWS : TRANSLATION_VIEWS.filter((v) => v !== 'needs-approval'),
    [canApprove],
  );

  const config: PagedListConfig<TranslationRow> = useMemo(
    () => ({
      ns: 'translations.list',
      endpoint: TRANSLATIONS_PATH,
      exportEndpoint: `${TRANSLATIONS_PATH}/export`,
      exportName: `translations-${language.code}`,
      exportKeepsSort: true,
      rowId: (row) => row.id,
      rowName: (row) => row.english,
      tabs: views,
      tabParam: 'view',
      // The language goes with every request, the export and the counts too.
      tabParams: () => ({ language: language.code }),
      search: { max: 200 },
      sorts: [
        {
          id: 'area',
          orders: [tl('sort.area.first'), tl('sort.area.second')],
          defaultDirection: 'asc',
        },
        {
          id: 'uses',
          orders: [tl('sort.uses.first'), tl('sort.uses.second')],
          defaultDirection: 'desc',
        },
        {
          id: 'updated',
          orders: [tl('sort.date.first'), tl('sort.date.second')],
          defaultDirection: 'desc',
        },
        {
          id: 'english',
          orders: [tl('sort.az.first'), tl('sort.az.second')],
          defaultDirection: 'asc',
        },
      ],
      defaultSort: 'area',
      fixedColumns: ['where'],
      optionalColumns: ['english', 'translation', 'uses', 'status', 'key', 'updated'],
      defaultColumns: ['english', 'translation', 'uses', 'status'],
      columnDefs,
      rowActions,
      bulk: canApprove
        ? [
            {
              id: 'approve',
              label: tl('bulk.approve'),
              run: (rows: readonly TranslationRow[]) => {
                const waiting = rows.filter((row) => {
                  const current = store.get(row.id);
                  return current === undefined ? row.approvableByYou : current.approvableByYou;
                });
                const plain = waiting.filter(
                  (row) => !isReadAlone({ ...row, ...store.get(row.id) }),
                );
                onOpen({
                  kind: 'approve',
                  rows: plain,
                  leftOut: waiting.length - plain.length,
                });
              },
            },
            {
              id: 'reviewed',
              label: tl('bulk.reviewed'),
              run: (rows: readonly TranslationRow[]) =>
                onOpen({
                  kind: 'reviewed',
                  rows: rows
                    .map((row) => ({ ...row, ...store.get(row.id) }))
                    .filter((row) => row.needsHumanReview),
                }),
            },
          ]
        : [],
      icon: 'columns',
      savedKey: TRANSLATIONS_SAVED_KEY,
      savedViews: true,
    }),
    [tl, columnDefs, rowActions, canApprove, onOpen, store, views, language.code],
  );

  const fields: readonly PagedFilterField[] = useMemo(
    () => [
      {
        id: 'area',
        label: tl('filter.name.area'),
        options: areas.map((value) => ({ value, label: placeOf(value).area })),
      },
      {
        id: 'kind',
        label: tl('filter.name.kind'),
        options: TRANSLATION_KINDS.map((value) => ({ value, label: tl(`filter.kind.${value}`) })),
      },
      {
        id: 'status',
        label: tl('filter.name.status'),
        options: (['missing', 'draft', 'reviewed', 'needs-approval', 'changed'] as const).map(
          (value) => ({ value, label: t(`status.${value}`) }),
        ),
      },
      {
        id: 'claim',
        label: tl('filter.name.claim'),
        options: [{ value: 'yes', label: tl('filter.yes') }],
      },
      {
        id: 'placeholders',
        label: tl('filter.name.placeholders'),
        options: [{ value: 'yes', label: tl('filter.yes') }],
      },
      {
        id: 'doubt',
        label: tl('filter.name.doubt'),
        options: [{ value: 'yes', label: tl('filter.yes') }],
      },
      {
        id: 'unedited',
        label: tl('filter.name.unedited'),
        options: [{ value: 'yes', label: tl('filter.yes') }],
      },
    ],
    [tl, t, areas],
  );

  // The tab counts follow the filters (not the tab, search or page).
  const loadCounts = useCallback(
    async (filters: Readonly<Record<string, string>>) => {
      const params = new URLSearchParams({ language: language.code });
      for (const key of ['area', 'kind', 'status', 'claim', 'placeholders', 'doubt', 'unedited']) {
        const value = filters[key];
        if (value !== undefined) params.set(key, value);
      }
      const result = await callApi<{ readonly counts: Readonly<Record<string, number>> }>(
        'GET',
        `${TRANSLATIONS_PATH}/counts?${params.toString()}`,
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
      onAnswer={(answer) => onAnswer?.(answer as { readonly areas?: readonly string[] })}
      heading={heading}
      dialogs={dialogs}
    />
  );
}
