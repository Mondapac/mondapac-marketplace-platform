'use client';

import { useState } from 'react';
import { toast } from '../feedback/toast-store.ts';
import { ActionMenu } from '../overlay/action-menu.tsx';
import { downloadReport, ReportDownloadError, type ReportFormat } from './report-download.ts';

/** One file of the menu, when the report has more files than one table as CSV and as XLSX. */
export interface ReportExportFile {
  readonly id: string;
  readonly format: ReportFormat;
  readonly label: string;
  readonly description: string;
  /** The query of its request, format included. */
  readonly query: string;
}

export interface ReportExportLabels {
  /** The button ("Export"). */
  readonly button: string;
  /** The line at the top of the open menu ("Figures for the shown period"). */
  readonly title: string;
  readonly csv: string;
  readonly csvHelp: string;
  readonly xlsx: string;
  readonly xlsxHelp: string;
  readonly done: string;
  /** The toast of a 403, before the button goes away. */
  readonly denied: string;
  readonly invalidFile: string;
  readonly unavailable: string;
  /** Why the button is disabled (the range is not valid). */
  readonly invalidRange: string;
}

/**
 * The Export button of a dashboard header: the report of the shown period as CSV or XLSX, fetched
 * through the panel's relay. A 403 says so once and hides the button (the session may not export
 * after all); any other failure is a toast and the button stays. `disabled` (a range that is not
 * valid) keeps it visible with the reason as its hint.
 */
export function ReportExportMenu({
  labels,
  path,
  queryFor,
  files,
  fallbackName,
  zone,
  disabled,
}: {
  readonly labels: ReportExportLabels;
  /** The relay path of the report. */
  readonly path: string;
  /** The query of the request for a format (the shown period or range, then `format`). */
  readonly queryFor: (format: ReportFormat) => string;
  /** The files to offer in place of the one table as CSV and as XLSX. */
  readonly files?: readonly ReportExportFile[];
  readonly fallbackName: string;
  readonly zone: string | null;
  readonly disabled: boolean;
}) {
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  if (hidden) return null;

  async function start(format: ReportFormat, query: string) {
    setBusy(true);
    try {
      await downloadReport({ path, query, format, fallbackName, zone });
      toast.success(labels.done, { id: 'dashboard-export' });
    } catch (reason) {
      if (reason instanceof ReportDownloadError && reason.reason === 'denied') {
        toast.error(labels.denied, { id: 'dashboard-export' });
        setHidden(true);
      } else {
        const invalid = reason instanceof ReportDownloadError && reason.reason === 'invalid';
        toast.error(invalid ? labels.invalidFile : labels.unavailable, { id: 'dashboard-export' });
      }
    } finally {
      setBusy(false);
    }
  }

  const standard: readonly ReportExportFile[] = [
    {
      id: 'csv',
      format: 'csv',
      label: labels.csv,
      description: labels.csvHelp,
      query: queryFor('csv'),
    },
    {
      id: 'xlsx',
      format: 'xlsx',
      label: labels.xlsx,
      description: labels.xlsxHelp,
      query: queryFor('xlsx'),
    },
  ];

  return (
    <ActionMenu
      label={labels.button}
      title={labels.title}
      disabled={busy || disabled}
      {...(disabled ? { hint: labels.invalidRange } : {})}
      items={(files ?? standard).map((file) => ({
        id: file.id,
        label: file.label,
        description: file.description,
        icon: 'download',
        onSelect: () => void start(file.format, file.query),
      }))}
    />
  );
}
