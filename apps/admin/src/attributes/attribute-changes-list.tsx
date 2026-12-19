'use client';

import {
  Button,
  changesColumns,
  type ListPagingMode,
  type RevisionChangeView,
  type SuperColumn,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useMemo } from 'react';
import { PagedSuperList } from '../shared/paged-list/paged-super-list.tsx';
import type { PagedFilterField, PagedListConfig } from '../shared/paged-list/types.ts';
import { formatInstant } from '../shared/format.ts';
import {
  API_ATTRIBUTES,
  REVISION_GROUP_NAMES,
  type ChangeListRow,
  type HistoryChangeRow,
  type RevisionGroupName,
} from './types.ts';

/** What the Changes list needs from its page: the Market's paging and the session. */
export interface ChangesListContext {
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly csrfToken: string;
}

export function changeViewOf(row: HistoryChangeRow): RevisionChangeView {
  return {
    group: row.group,
    label: row.label,
    item: row.item,
    locale: row.locale,
    before: row.before,
    after: row.after,
  };
}

const COLUMNS = ['revision', 'change', 'item', 'before', 'after', 'who', 'when'] as const;

/**
 * The Changes view of an attribute's History tab as a super list (rule 14): one row per change,
 * search, a type filter, sort, column choice, saved filters (personal and shared), CSV and XLSX
 * export, and page numbers or Previous and Next by the Market's "List paging" setting. A revision
 * (the Timeline's "Show all") narrows it to that revision until the admin shows all revisions.
 */
export function AttributeChangesList({
  attributeId,
  focus,
  context,
  onClearFocus,
}: {
  readonly attributeId: string;
  readonly focus: { readonly revision: number; readonly group: RevisionGroupName } | null;
  readonly context: ChangesListContext;
  readonly onClearFocus?: () => void;
}) {
  const t = useTranslations('attributes.revisions');
  const tl = useTranslations('attributes.changes-list');
  const locale = useLocale();
  const base = `${API_ATTRIBUTES}/${encodeURIComponent(attributeId)}`;

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<ChangeListRow> => {
      const labels = {
        revision: t('col.revision'),
        change: t('col.change'),
        item: t('col.item'),
        before: t('col.before'),
        after: t('col.after'),
        who: t('col.who'),
        when: t('col.when'),
      };
      const found = changesColumns(labels).find((column) => column.id === id);
      if (found === undefined) throw new Error(`unknown column ${id}`);
      const authorOf = (row: ChangeListRow): string =>
        row.by.kind === 'member' ? (row.by.displayName ?? t('who.former')) : t('who.platform');
      return {
        ...found,
        header,
        cell: (row) =>
          found.cell({
            ...changeViewOf(row),
            revisionNo: row.revisionNo,
            who: authorOf(row),
            when: formatInstant(row.at, locale),
            key: `${row.revisionNo}.${row.field}`,
          }),
      };
    },
    [t, locale],
  );

  const config: PagedListConfig<ChangeListRow> = useMemo(
    () => ({
      ns: 'attributes.changes-list',
      endpoint: `${base}/changes`,
      exportEndpoint: `${base}/changes/export`,
      exportName: 'attribute-changes',
      rowId: (row) => `${row.revisionNo}.${row.field}.${row.locale ?? ''}`,
      rowName: (row) => `${t('revision', { number: row.revisionNo })}: ${row.label}`,
      tabs: ['all'],
      tabParams: () =>
        focus === null ? {} : { revision: String(focus.revision), group: focus.group },
      search: { max: 120 },
      sorts: [
        {
          id: 'revision',
          orders: [tl('sort.date.first'), tl('sort.date.second')],
          defaultDirection: 'desc',
        },
      ],
      defaultSort: 'revision',
      fixedColumns: ['revision'],
      optionalColumns: COLUMNS.filter((column) => column !== 'revision'),
      defaultColumns: COLUMNS.filter((column) => column !== 'revision'),
      columnDefs,
      rowActions: () => [],
      readOnly: true,
      icon: 'search',
      savedKey: 'admin.catalog.attribute-changes',
    }),
    [base, t, tl, columnDefs, focus],
  );

  const fields: readonly PagedFilterField[] = [
    {
      id: 'group',
      label: tl('filter.name.group'),
      options: REVISION_GROUP_NAMES.map((group) => ({
        value: group,
        label: t(`group.${group}`),
      })),
    },
  ];

  return (
    <PagedSuperList
      key={focus === null ? 'all' : `${focus.revision}.${focus.group}`}
      config={config}
      paging={context.paging}
      accountId={context.accountId}
      marketId={context.marketId}
      fields={fields}
      csrfToken={context.csrfToken}
      embedded
      heading={
        focus === null || onClearFocus === undefined ? undefined : (
          <p className="flex flex-wrap items-center gap-2 text-sm text-fg-muted">
            {t('chip.revision', { number: focus.revision })} · {t(`group.${focus.group}`)}
            <Button variant="link" size="sm" onClick={onClearFocus}>
              {tl('show-all-revisions')}
            </Button>
          </p>
        )
      }
    />
  );
}
