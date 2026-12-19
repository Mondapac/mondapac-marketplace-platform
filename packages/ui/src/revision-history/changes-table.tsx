'use client';

import type { ReactNode } from 'react';
import type { SuperColumn } from '../list/super-table.tsx';
import type { RevisionChangeView } from './types.ts';

/** A row of the Changes view: one change with its revision, author and time. */
export interface ChangeRowView extends RevisionChangeView {
  readonly revisionNo: number;
  readonly who: string;
  readonly when: ReactNode;
  /** The row's own identity, stable across pages ("12.3"). */
  readonly key: string;
}

export interface ChangesColumnLabels {
  readonly revision: string;
  readonly change: string;
  readonly item: string;
  readonly before: string;
  readonly after: string;
  readonly who: string;
  readonly when: string;
}

/** The columns that may be hidden, in their order. Revision, Change and Item are always shown. */
export const CHANGES_OPTIONAL_COLUMNS = ['before', 'after', 'who', 'when'] as const;
export type ChangesOptionalColumn = (typeof CHANGES_OPTIONAL_COLUMNS)[number];

/**
 * The columns of the Changes view for `SuperTable` (the same table as every super list): Revision,
 * Change, Item, Before, After, Who, When. `visible` is the optional columns the reader kept.
 */
export function changesColumns(
  labels: ChangesColumnLabels,
  visible: readonly ChangesOptionalColumn[] = CHANGES_OPTIONAL_COLUMNS,
): SuperColumn<ChangeRowView>[] {
  const show = new Set(visible);
  const columns: SuperColumn<ChangeRowView>[] = [
    {
      id: 'revision',
      header: labels.revision,
      primary: true,
      numeric: true,
      cell: (row) => row.revisionNo,
    },
    { id: 'change', header: labels.change, cell: (row) => row.label },
    {
      id: 'item',
      header: labels.item,
      cell: (row) =>
        row.item === null && row.locale === null ? (
          '—'
        ) : (
          <bdi className="wrap-anywhere">
            {[row.item, row.locale].filter((part) => part !== null).join(' · ')}
          </bdi>
        ),
    },
  ];
  if (show.has('before')) {
    columns.push({
      id: 'before',
      header: labels.before,
      cell: (row) => <bdi className="wrap-anywhere">{row.before}</bdi>,
    });
  }
  if (show.has('after')) {
    columns.push({
      id: 'after',
      header: labels.after,
      cell: (row) => <bdi className="wrap-anywhere">{row.after}</bdi>,
    });
  }
  if (show.has('who')) columns.push({ id: 'who', header: labels.who, cell: (row) => row.who });
  if (show.has('when')) {
    columns.push({
      id: 'when',
      header: labels.when,
      headClassName: 'min-w-40',
      // A date and time never breaks inside, so the column is as wide as its longest value and a
      // narrow table scrolls instead of cutting the time off (phase 2 review).
      cell: (row) => <span className="lg:whitespace-nowrap">{row.when}</span>,
    });
  }
  return columns;
}
