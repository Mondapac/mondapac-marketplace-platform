'use client';

import {
  ActionMenu,
  ExportDialog,
  toast,
  type ActionMenuItem,
  type ExportFormat,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useStepUpProof } from '../../step-up/step-up.tsx';
import { MembersExportFailure, downloadMembers, exportBody } from './members-export.ts';
import {
  MEMBER_EXPORT_PERMISSION,
  MEMBER_GRANT_PERMISSION,
  MOVE_MAX_MEMBERS,
  type OptionalColumn,
  type Query,
} from './types.ts';

export interface MembersSelection {
  readonly rowIds: readonly string[];
  readonly allMatching: boolean;
  /** Rows the view, search and filters match; null with Previous and next. */
  readonly total: number | null;
}

/**
 * The Bulk action menu of the Members list: give the ticked buyers a level (never "all matching": a
 * bulk change names its members), and export the ticked rows or all that match.
 */
export function MembersBulk({
  selection,
  buyers,
  query,
  columns,
  permissionKeys,
  csrfToken,
  onGive,
}: {
  readonly selection: MembersSelection;
  /** How many buyers are among the ticked rows. */
  readonly buyers: number;
  readonly query: Query;
  readonly columns: readonly OptionalColumn[];
  readonly permissionKeys: readonly string[];
  readonly csrfToken: string;
  readonly onGive: () => void;
}) {
  const t = useTranslations('memberships.members.bulk');
  const ts = useTranslations('sales-lists.export');
  const prove = useStepUpProof();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const count = selection.allMatching ? selection.total : selection.rowIds.length;

  async function exportFile(format: ExportFormat) {
    setBusy(true);
    const rowIds = selection.allMatching ? null : selection.rowIds;
    try {
      await toast.promise(
        downloadMembers(exportBody({ format, columns, query, rowIds }), csrfToken, prove),
        {
          pending: ts('pending'),
          success: (rows) => (rows === null ? ts('done-unknown') : ts('done', { count: rows })),
          error: (error: unknown) =>
            error instanceof MembersExportFailure
              ? t(`error.${error.problem}`, error.values)
              : t('error.unavailable'),
        },
        { id: 'members-export' },
      );
    } catch {
      // The toast says what went wrong.
    } finally {
      setBusy(false);
    }
  }

  const giveProblem = selection.allMatching
    ? t('give-not-all')
    : buyers === 0
      ? t('give-no-buyers')
      : buyers > MOVE_MAX_MEMBERS
        ? t('give-too-many', { max: MOVE_MAX_MEMBERS })
        : null;
  const items: ActionMenuItem[] = [
    ...(permissionKeys.includes(MEMBER_GRANT_PERMISSION)
      ? [
          {
            id: 'give',
            label: t('give'),
            description: giveProblem ?? t('give-help'),
            icon: 'star' as const,
            disabled: giveProblem !== null,
            onSelect: onGive,
          },
        ]
      : []),
    ...(permissionKeys.includes(MEMBER_EXPORT_PERMISSION)
      ? [
          {
            id: 'export',
            label: ts('menu'),
            description: ts('menu-help'),
            icon: 'download' as const,
            onSelect: () => setOpen(true),
          },
        ]
      : []),
  ];
  if (items.length === 0) return null;
  return (
    <>
      <ActionMenu
        label={t('button')}
        title={count === null ? t('all-open') : t('selected', { count })}
        items={items}
        disabled={(!selection.allMatching && selection.rowIds.length === 0) || busy}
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
