'use client';

import {
  ExportDialog,
  pagedQueryString,
  toast,
  type ExportFormat,
  type PagedDateRanges,
  type PagedSelection,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useState, type ReactNode } from 'react';
import { MembersExportFailure, downloadMembers } from '../memberships/members/members-export.ts';
import type { ListPagingMode } from '../shared/paged-list/types.ts';
import { useStepUpProof } from '../step-up/step-up.tsx';
import { whenRange } from './address.ts';
import { LOG_ENDPOINT, VIEWS } from './types.ts';

const TARGET = { path: `${LOG_ENDPOINT}/export`, fileName: 'activity' };
/** What the list calls its views and search in the query of its route; the export takes the same. */
export const LIST_QUERY = {
  tabs: VIEWS,
  tabParam: 'view',
  search: { max: 80, saved: false },
} as const;
/** The day filter: one choice on the page, two instants for the API. */
const WHEN = { id: 'when', label: '', options: [], range: { from: 'from', to: 'to' } } as const;
/** What a page of the list asks and a file does not. */
const PAGE_ONLY = ['page', 'pageSize', 'paging', 'sort'];

/** The body of the export: the ticked records, or the filters and the order of the list. */
export function exportBody(
  selection: PagedSelection,
  columns: readonly string[],
  format: ExportFormat,
  zone: string,
  paging: ListPagingMode,
): { readonly format: ExportFormat } & Readonly<Record<string, unknown>> {
  const shown = { format, ...(columns.length === 0 ? {} : { columns: columns.join(',') }) };
  if (selection.kind === 'ids') {
    const { ids, direction } = selection;
    return { ...shown, ids, ...(direction === undefined ? {} : { direction }) };
  }
  const dates: PagedDateRanges = {
    fields: [WHEN],
    resolve: (when) => whenRange(when, zone, new Date()),
  };
  const params = new URLSearchParams(pagedQueryString(LIST_QUERY, selection.query, paging, dates));
  for (const name of PAGE_ONLY) params.delete(name);
  return { ...Object.fromEntries(params), ...shown };
}

/**
 * The Export action of the list: the dialog for the format, the two-step code, and one toast that
 * follows the file. `start` opens it for a selection and the columns on show.
 */
export function useActivityExport({
  zone,
  paging,
  csrfToken,
}: {
  readonly zone: string;
  readonly paging: ListPagingMode;
  readonly csrfToken: string;
}): {
  readonly start: (selection: PagedSelection, columns: readonly string[]) => void;
  readonly dialog: ReactNode;
} {
  const t = useTranslations('activity-log.export');
  const ts = useTranslations('sales-lists.export');
  const prove = useStepUpProof();
  const [ask, setAsk] = useState<{
    readonly selection: PagedSelection;
    readonly columns: readonly string[];
  } | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const start = useCallback((selection: PagedSelection, columns: readonly string[]) => {
    setAsk({ selection, columns });
    setOpen(true);
  }, []);

  async function exportFile(format: ExportFormat) {
    if (ask === null) return;
    setBusy(true);
    try {
      await toast.promise(
        downloadMembers(
          exportBody(ask.selection, ask.columns, format, zone, paging),
          csrfToken,
          prove,
          TARGET,
        ),
        {
          pending: ts('pending'),
          success: (count) => (count === null ? ts('done-unknown') : t('done', { count })),
          error: (error: unknown) =>
            error instanceof MembersExportFailure && error.problem !== 'too-broad'
              ? t(`error.${error.problem}`, error.values)
              : t('error.unavailable'),
        },
        { id: 'activity-export' },
      );
    } catch {
      // The toast says what went wrong.
    } finally {
      setBusy(false);
    }
  }

  const count =
    ask === null
      ? null
      : ask.selection.kind === 'ids'
        ? ask.selection.ids.length
        : ask.selection.total;
  return {
    start,
    dialog: (
      <ExportDialog
        open={open}
        onClose={() => setOpen(false)}
        busy={busy}
        labels={{
          title: count === null ? t('title-all') : t('title', { count }),
          body: t('body'),
          legend: ts('legend'),
          csv: ts('csv'),
          csvHelp: ts('csv-help'),
          xlsx: ts('xlsx'),
          xlsxHelp: ts('xlsx-help'),
          confirm: ts('confirm'),
          cancel: ts('cancel'),
        }}
        onConfirm={(format) => {
          setOpen(false);
          void exportFile(format);
        }}
      />
    ),
  };
}
