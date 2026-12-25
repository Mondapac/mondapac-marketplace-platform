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
import { PagedSuperList } from '../paged-list/paged-super-list.tsx';
import type { PagedFilterField, PagedListConfig } from '../paged-list/types.ts';
import { useInstant } from '../panel-zone.tsx';
import type { ChangeListRow, HistoryChangeRow, RevisionGroupName } from './types.ts';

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

/** Where a record's history lives and how its page words it (revision history design). */
export interface RevisionHistorySource {
  /** The record's API path: `…/revisions`, `…/changes` and `…/changes/export` hang off it. */
  readonly base: string;
  /** The messages of the Timeline and the shared words (`attributes.revisions`). */
  readonly ns: string;
  /** The messages of the Changes super list (`attributes.changes-list`). */
  readonly listNs: string;
  /** The saved-filter list key (`admin.catalog.attribute-changes`). */
  readonly savedKey: string;
  /** The start of the export file name (`attribute-changes`). */
  readonly exportName: string;
  /** The change types the record has, in display order: the type filter offers these. */
  readonly groups: readonly RevisionGroupName[];
}

/**
 * The Changes view of a History tab as a super list (rule 14): one row per change, search, a type
 * filter, sort, column choice, saved filters (personal and shared), CSV and XLSX export, and page
 * numbers or Previous and Next by the Market's "List paging" setting. A revision (the Timeline's
 * "Show all") narrows it to that revision until the admin shows all revisions.
 */
export function ChangesList({
  source,
  focus,
  context,
  onClearFocus,
}: {
  readonly source: RevisionHistorySource;
  readonly focus: { readonly revision: number; readonly group: RevisionGroupName } | null;
  readonly context: ChangesListContext;
  readonly onClearFocus?: () => void;
}) {
  // messages: by caller
  const t = useTranslations(source.ns);
  // messages: by caller
  const tl = useTranslations(source.listNs);
  const locale = useLocale();
  const instant = useInstant();
  const { base, listNs, exportName, savedKey } = source;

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
            when: instant(row.at),
            key: `${row.revisionNo}.${row.field}`,
          }),
      };
    },
    [t, locale],
  );

  const config: PagedListConfig<ChangeListRow> = useMemo(
    () => ({
      ns: listNs,
      endpoint: `${base}/changes`,
      exportEndpoint: `${base}/changes/export`,
      exportName,
      rowId: (row) => `${row.revisionNo}.${row.field}.${row.locale ?? ''}`,
      rowName: (row) => `${t('revision', { number: row.revisionNo })}: ${row.label}`,
      tabs: ['all'],
      tabParams: () => (focus === null ? {} : { revision: String(focus.revision) }),
      exportKeepsSort: true,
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
      savedKey,
    }),
    [base, listNs, exportName, savedKey, t, tl, columnDefs, focus],
  );

  const fields: readonly PagedFilterField[] = [
    {
      id: 'group',
      label: tl('filter.name.group'),
      options: source.groups.map((group) => ({
        value: group,
        label: t(`group.${group}`),
      })),
    },
  ];

  return (
    <PagedSuperList
      key={focus === null ? 'all' : String(focus.revision)}
      config={config}
      paging={context.paging}
      accountId={context.accountId}
      marketId={context.marketId}
      fields={fields}
      csrfToken={context.csrfToken}
      embedded
      heading={
        focus === null || onClearFocus === undefined ? undefined : (
          <p role="status" className="flex flex-wrap items-center gap-2 text-sm text-fg-muted">
            {tl('showing-revision', { number: focus.revision })}
            <Button variant="link" size="sm" onClick={onClearFocus}>
              {tl('show-all-revisions')}
            </Button>
          </p>
        )
      }
    />
  );
}
