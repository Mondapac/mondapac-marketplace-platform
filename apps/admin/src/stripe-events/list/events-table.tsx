'use client';

import { SuperTable, type MenuItem, type RowSelectionState, type SuperColumn } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { EmptyWord, TimeCell } from '../../sales/cells.tsx';
import { StateBadge } from '../state-badge.tsx';
import type { EventRow } from '../types.ts';
import { useEventText } from '../use-event-text.ts';
import type { OptionalColumn } from './events-columns.ts';

/**
 * The events of one page, from one column definition (`SuperTable`): a box to select the row, what
 * the event is about with its id, its state, the tries and when it was received, then the optional
 * columns the admin chose, and the row Actions menu last. From 1024 px a table; below it each event
 * is a card. No button stands in a row: Open and Run again are in the Actions menu.
 */
export function EventsTable({
  rows,
  columns,
  zone,
  selection,
  empty,
  skeletonRows,
  actions,
}: {
  readonly rows: readonly EventRow[];
  readonly columns: readonly OptionalColumn[];
  readonly zone: string;
  readonly selection: RowSelectionState;
  readonly empty?: ReactNode;
  readonly skeletonRows?: number;
  readonly actions: (row: EventRow) => readonly MenuItem[];
}) {
  const t = useTranslations('stripe-events');
  const tl = useTranslations('stripe-events.list');
  const text = useEventText();
  const href = (row: EventRow) => `/stripe-events/${encodeURIComponent(row.eventId)}`;

  const optional = (column: OptionalColumn, row: EventRow): ReactNode => {
    switch (column) {
      case 'type':
        return <span className="[overflow-wrap:anywhere]">{row.type}</span>;
      case 'object':
        return <span className="[overflow-wrap:anywhere]">{row.objectId}</span>;
      case 'next-try':
        return <TimeCell at={row.nextTryAt} zone={zone} empty={t('no-next-try')} />;
      case 'finished':
        return <TimeCell at={row.finishedAt} zone={zone} empty={t('not-finished')} />;
    }
  };

  const defs: SuperColumn<EventRow>[] = [
    {
      id: 'event',
      header: tl('col.event'),
      primary: true,
      headClassName: 'min-w-56',
      cell: (row) => (
        <span className="flex min-w-0 flex-col">
          <a className="font-medium text-link underline" href={href(row)}>
            {text.kind(row.kind)}
          </a>
          <span className="text-sm font-normal text-fg-muted [overflow-wrap:anywhere]">
            {row.eventId}
          </span>
        </span>
      ),
    },
    {
      id: 'state',
      header: tl('col.state'),
      corner: true,
      cell: (row) =>
        row.reviewedAt === null ? (
          <StateBadge state={row.state} />
        ) : (
          <span className="flex flex-col items-start">
            <StateBadge state={row.state} />
            <EmptyWord>{t('detail.review')}</EmptyWord>
          </span>
        ),
    },
    {
      id: 'tries',
      header: tl('col.tries'),
      cell: (row) =>
        row.runAgain ? (
          <span className="flex flex-col">
            <span className="tabular-nums">{row.tries}</span>
            <EmptyWord>{t('run-again')}</EmptyWord>
          </span>
        ) : (
          <span className="tabular-nums">{row.tries}</span>
        ),
    },
    {
      id: 'received',
      header: tl('col.received'),
      skeleton: 'date',
      cell: (row) => <TimeCell at={row.receivedAt} zone={zone} />,
    },
    ...columns.map((column): SuperColumn<EventRow> => ({
      id: column,
      header: tl(`col.${column}`),
      cell: (row) => optional(column, row),
    })),
  ];

  return (
    <SuperTable<EventRow>
      caption={t('title')}
      rows={rows}
      rowId={(row) => row.eventId}
      rowName={(row) => tl('row-name', { kind: text.kind(row.kind), id: row.eventId })}
      columns={defs}
      rowLink={{ href, primaryHasLink: true }}
      selection={{
        state: selection,
        labels: {
          page: tl('select.page'),
          pageShort: tl('select.page-short'),
          row: (name) => tl('select.row', { name }),
        },
      }}
      actions={{
        header: tl('col.actions'),
        label: (name) => tl('actions.for', { name }),
        items: actions,
      }}
      empty={empty}
      {...(skeletonRows === undefined ? {} : { skeletonRows })}
      minWidthClass={defs.length > 6 ? 'lg:min-w-360' : 'lg:min-w-280'}
    />
  );
}
