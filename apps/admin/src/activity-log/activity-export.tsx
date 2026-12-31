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

/** What the list calls its views and search in the query of its route; the export takes the same. */
export const LIST_QUERY = {
  tabs: VIEWS,
  tabParam: 'view',
  search: { max: 80, saved: false },
} as const;
/** One list of the Audit Logs as a file: its route, and the words of its dialog and its toast. */
export interface AuditExport {
  readonly target: { readonly path: string; readonly fileName: string };
  readonly ns: 'activity-log.export' | 'audit-integrity.export';
  readonly list: {
    readonly tabs: readonly string[];
    readonly tabParam: string;
    readonly search: { readonly max: number; readonly saved: boolean };
  };
  /** What a page of the list asks and the file does not. */
  readonly pageOnly: readonly string[];
}
export const ACTIVITY_EXPORT: AuditExport = {
  target: { path: `${LOG_ENDPOINT}/export`, fileName: 'activity' },
  ns: 'activity-log.export',
  list: LIST_QUERY,
  pageOnly: ['page', 'pageSize', 'paging', 'sort'],
};
/** The day filter: one choice on the page, two instants for the API. */
const WHEN = { id: 'when', label: '', options: [], range: { from: 'from', to: 'to' } } as const;

/** The body of the export: the ticked records, or the filters and the order of the list. */
export function exportBody(
  selection: PagedSelection,
  columns: readonly string[],
  format: ExportFormat,
  zone: string,
  paging: ListPagingMode,
  { list, pageOnly }: AuditExport = ACTIVITY_EXPORT,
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
  const params = new URLSearchParams(pagedQueryString(list, selection.query, paging, dates));
  for (const name of pageOnly) params.delete(name);
  return { ...Object.fromEntries(params), ...shown };
}

/**
 * The Export action of the list: the dialog for the format, the two-step code, and one toast that
 * follows the file. `start` opens it for a selection and the columns on show.
 */
export function useAuditExport({
  of,
  zone,
  paging,
  csrfToken,
}: {
  readonly of: AuditExport;
  readonly zone: string;
  readonly paging: ListPagingMode;
  readonly csrfToken: string;
}): {
  readonly start: (selection: PagedSelection, columns: readonly string[]) => void;
  readonly dialog: ReactNode;
} {
  // messages: by caller
  const t = useTranslations(of.ns);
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
          exportBody(ask.selection, ask.columns, format, zone, paging, of),
          csrfToken,
          prove,
          of.target,
        ),
        {
          pending: ts('pending'),
          success: (count) => (count === null ? ts('done-unknown') : t('done', { count })),
          error: (error: unknown) =>
            error instanceof MembersExportFailure && error.problem !== 'too-broad'
              ? t(`error.${error.problem}`, error.values)
              : t('error.unavailable'),
        },
        { id: `${of.target.fileName}-export` },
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
