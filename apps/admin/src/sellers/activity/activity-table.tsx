'use client';

import { SuperTable, type RowSelectionState, type SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { ShortIdCell, TimeCell } from '../../sales/cells.tsx';
import type { OptionalColumn } from './activity-columns.ts';
import { actionWords, type ActivityRow } from './activity-types.ts';
import { listText, midSentenceStart } from '../../shared/intl.ts';
import { useFieldWords } from '../../shared/code-words.ts';

/**
 * The rows of one page, from one column definition (`SuperTable`): a box to select the row, when,
 * who, the action and the fields it changed, then the optional columns the admin chose. Read only:
 * no row has actions. From 1024 px a table; below it each row is a card with labelled lines (the
 * action first, the time in its corner).
 */
export function ActivityTable({
  rows,
  columns,
  zone,
  selection,
  empty,
  skeletonRows,
}: {
  readonly rows: readonly ActivityRow[];
  readonly columns: readonly OptionalColumn[];
  readonly zone: string;
  readonly selection: RowSelectionState;
  readonly empty?: ReactNode;
  readonly skeletonRows?: number;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('sellers.activity');
  const ta = useTranslations('code-words.action');
  const fieldOf = useFieldWords();
  /** What was done in the panel's words; an action without them by its own code. */
  const actionOf = (action: string) =>
    ta.has(action as 'sellers.store-hours.changed')
      ? ta(action as 'sellers.store-hours.changed')
      : actionWords(action);

  const who = (row: ActivityRow): ReactNode => (
    <>
      <span>
        <bdi>{row.actor.name ?? t(`actor.${row.actor.kind}`)}</bdi>
      </span>
      {row.actingAs ? (
        <span className="block text-xs text-fg-muted">{t('acting-as-note')}</span>
      ) : null}
    </>
  );

  const optional = (column: OptionalColumn, row: ActivityRow): ReactNode => {
    switch (column) {
      case 'area':
        return t(`area.${row.area}`);
      case 'acting-as':
        return row.actingAs ? t('yes') : t('no');
      case 'row-id':
        return <ShortIdCell id={row.id} />;
    }
  };

  const defs: SuperColumn<ActivityRow>[] = [
    {
      id: 'action',
      header: t('col.action'),
      primary: true,
      cell: (row) => (
        <>
          <span className="font-medium">{actionOf(row.action)}</span>
          <div className="font-mono text-xs text-fg-muted wrap-anywhere">{row.action}</div>
        </>
      ),
    },
    {
      id: 'when',
      header: t('col.when'),
      corner: true,
      skeleton: 'date',
      cell: (row) => <TimeCell at={row.occurredAt} zone={zone} />,
    },
    { id: 'who', header: t('col.who'), cell: who },
    {
      id: 'fields',
      header: t('col.fields'),
      cell: (row) =>
        row.fields.length === 0 ? (
          <span className="text-fg-muted">{t('no-fields')}</span>
        ) : (
          <span className="wrap-anywhere">
            {listText(
              row.fields.map((field) => midSentenceStart(fieldOf(field), pageLocale)),
              pageLocale,
            )}
          </span>
        ),
    },
    ...columns.map((column): SuperColumn<ActivityRow> => ({
      id: column,
      header: t(`col.${column}`),
      cell: (row) => optional(column, row),
    })),
  ];

  return (
    <SuperTable<ActivityRow>
      caption={t('title')}
      rows={rows}
      rowId={(row) => row.id}
      rowName={(row) => actionOf(row.action)}
      columns={defs}
      selection={{
        state: selection,
        labels: {
          page: t('select.page'),
          pageShort: t('select.page-short'),
          row: (name) => t('select.row', { name }),
        },
      }}
      empty={empty}
      {...(skeletonRows === undefined ? {} : { skeletonRows })}
      minWidthClass="lg:min-w-300"
    />
  );
}
