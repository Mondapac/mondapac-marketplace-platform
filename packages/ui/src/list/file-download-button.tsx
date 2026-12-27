'use client';

import { useState } from 'react';
import { Button } from '../form/button.tsx';
import { toast } from '../feedback/toast-store.ts';
import {
  ExportDialog,
  saveFile,
  type ExportDialogLabels,
  type ExportFormat,
} from './export-dialog.tsx';

const TYPES: Readonly<Record<ExportFormat, string>> = {
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export interface FileDownloadLabels extends ExportDialogLabels {
  readonly button: string;
  readonly pending: string;
  readonly done: string;
  /** The person may not have this file (401 and 403). */
  readonly denied: string;
  readonly failed: string;
}

async function download(path: string, name: string, format: ExportFormat): Promise<void> {
  const response = await fetch(`/api/${path}?format=${format}`, {
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(String(response.status));
  // An answer that is not the file asked for (a proxy's error page) is never saved.
  const type = (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
  if (type !== TYPES[format]) throw new Error('type');
  const named = /filename="([^"/\\]+)"/.exec(
    response.headers.get('content-disposition') ?? '',
  )?.[1];
  // The bytes as sent: text() would drop the CSV's byte order mark, which Excel needs.
  saveFile(
    new Blob([await response.arrayBuffer()], { type: TYPES[format] }),
    named ?? `${name}.${format}`,
  );
}

/**
 * A button for one whole document as a file (the statement of a payout): it asks CSV or XLSX, gets
 * the file through the panel's own relay and says how it went.
 */
export function FileDownloadButton({
  path,
  name,
  labels,
}: {
  /** The export route, without `/api/` and without a query. */
  readonly path: string;
  /** The file's name when the answer gives none, without its ending. */
  readonly name: string;
  readonly labels: FileDownloadLabels;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function start(format: ExportFormat) {
    setOpen(false);
    setBusy(true);
    try {
      await toast.promise(
        download(path, name, format),
        {
          pending: labels.pending,
          success: labels.done,
          error: (error: unknown) =>
            error instanceof Error && (error.message === '401' || error.message === '403')
              ? labels.denied
              : labels.failed,
        },
        { id: `download-${path}` },
      );
    } catch {
      // The toast says what went wrong.
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="secondary" loading={busy} onClick={() => setOpen(true)}>
        {labels.button}
      </Button>
      <ExportDialog
        open={open}
        onClose={() => setOpen(false)}
        busy={busy}
        labels={labels}
        onConfirm={(format) => void start(format)}
      />
    </>
  );
}
