'use client';

import { ActionMenu, ExportDialog, toast, type ExportFormat } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { MembersExportFailure, downloadMembers } from '../../memberships/members/members-export.ts';
import { useStepUpProof } from '../../step-up/step-up.tsx';
import {
  POINTS_MEMBERS_EXPORT_PATH,
  POINTS_MEMBER_EXPORT,
  exportBody,
  type OptionalColumn,
  type Query,
} from './types.ts';

const TARGET = { path: POINTS_MEMBERS_EXPORT_PATH, fileName: 'points-members' };

/** The Bulk action menu of the members: the file of the ticked rows, or of all that match. */
export function PointsMembersBulk({
  rowIds,
  allMatching,
  total,
  query,
  columns,
  permissionKeys,
  csrfToken,
}: {
  readonly rowIds: readonly string[];
  readonly allMatching: boolean;
  /** Rows the view, search and filters match; null with Previous and next. */
  readonly total: number | null;
  readonly query: Query;
  readonly columns: readonly OptionalColumn[];
  readonly permissionKeys: readonly string[];
  readonly csrfToken: string;
}) {
  const t = useTranslations('points-program.members.bulk');
  const ts = useTranslations('sales-lists.export');
  const prove = useStepUpProof();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const count = allMatching ? total : rowIds.length;
  if (!permissionKeys.includes(POINTS_MEMBER_EXPORT)) return null;

  async function exportFile(format: ExportFormat) {
    setBusy(true);
    const body = exportBody({ format, columns, query, rowIds: allMatching ? null : rowIds });
    try {
      await toast.promise(
        downloadMembers(body, csrfToken, prove, TARGET),
        {
          pending: ts('pending'),
          success: (rows) => (rows === null ? ts('done-unknown') : ts('done', { count: rows })),
          error: (error: unknown) =>
            error instanceof MembersExportFailure
              ? t(`error.${error.problem}`, error.values)
              : t('error.unavailable'),
        },
        { id: 'points-members-export' },
      );
    } catch {
      // The toast says what went wrong.
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ActionMenu
        label={t('button')}
        title={count === null ? t('all-open') : t('selected', { count })}
        items={[
          {
            id: 'export',
            label: ts('menu'),
            description: ts('menu-help'),
            icon: 'download' as const,
            onSelect: () => setOpen(true),
          },
        ]}
        disabled={(!allMatching && rowIds.length === 0) || busy}
      />
      <ExportDialog
        open={open}
        onClose={() => setOpen(false)}
        busy={busy}
        labels={{
          title: count === null ? ts('title-all') : ts('title', { count }),
          body: t('export-body'),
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
    </>
  );
}
