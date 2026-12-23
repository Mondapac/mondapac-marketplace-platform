'use client';

import { Badge, Menu, type MenuItem } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { shortInstantInZone } from '../../shared/format.ts';
import { PopupConfirmDialog } from './popup-dialogs.tsx';
import { EditorCard } from './popup-fields.tsx';
import { currentVersion, type PopupDetail, type PopupVersionRow } from './popup-types.ts';

/**
 * The saved versions of a popup, newest first as the API answers them: who saved each one, whether
 * it is the draft or the approved one, its Preview, and Restore, which copies it into a new draft.
 * The version the form already shows has nothing to restore.
 */
export function PopupVersions({
  popup,
  canRestore,
  unsaved,
  csrfToken,
  zone,
  onPreview,
  onRestored,
}: {
  readonly popup: PopupDetail;
  readonly canRestore: boolean;
  /** The form has changes a restore would lose. */
  readonly unsaved: boolean;
  readonly csrfToken: string;
  readonly zone: string;
  readonly onPreview: (version: PopupVersionRow) => void;
  readonly onRestored: (detail: PopupDetail, from: number) => void;
}) {
  const t = useTranslations('content.popups.editor');
  const locale = useLocale();
  const router = useRouter();
  // `ended` is read when the dialog opens, so its words do not change under the reader.
  const [asking, setAsking] = useState<{ row: PopupVersionRow; ended: boolean } | null>(null);
  const shownId = currentVersion(popup)?.id;
  const when = (value: string) => shortInstantInZone(value, locale, zone);

  const itemsOf = (row: PopupVersionRow): MenuItem[] => [
    { id: 'preview', label: t('version-preview'), onSelect: () => onPreview(row) },
    ...(canRestore && row.id !== shownId
      ? [
          {
            id: 'restore',
            label: t('version-restore'),
            ...(unsaved ? { disabled: true, reason: t('version-restore-unsaved') } : {}),
            onSelect: () => setAsking({ row, ended: Date.parse(row.endsAt) <= Date.now() }),
          },
        ]
      : []),
  ];

  return (
    <EditorCard section="versions" title={t('versions-title')}>
      <ul className="m-0 flex list-none flex-col divide-y divide-line p-0 text-sm">
        {popup.versions.map((row) => (
          <li key={row.id} className="flex min-w-0 items-start gap-3 py-2 first:pt-0 last:pb-0">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{t('version-no', { version: row.versionNo })}</span>
                {row.id === popup.live?.id ? (
                  <Badge tone="success">{t('version-state.live')}</Badge>
                ) : null}
                {row.id === popup.draft?.id ? (
                  <Badge tone="attention">{t('version-state.draft')}</Badge>
                ) : null}
              </span>
              <span className="flex flex-wrap gap-x-3 text-fg-muted">
                <span className="wrap-anywhere">
                  {t('version-saved', {
                    named: row.createdBy.displayName === null ? 'no' : 'yes',
                    name: row.createdBy.displayName ?? '',
                    when: when(row.createdAt),
                  })}
                </span>
                {row.approvedAt === null ? null : (
                  <span>{t('version-approved', { when: when(row.approvedAt) })}</span>
                )}
              </span>
            </div>
            <Menu
              label={t('version-menu', { version: row.versionNo })}
              items={itemsOf(row)}
              width="narrow"
            />
          </li>
        ))}
      </ul>
      {asking === null ? null : (
        <PopupConfirmDialog
          kind="restore"
          open
          popup={{ id: popup.id, name: popup.internalName }}
          versionNo={asking.row.versionNo}
          notes={
            <>
              {popup.draft === null ? null : (
                <p>{t('restore-replaces', { version: popup.draft.versionNo })}</p>
              )}
              {popup.pending ? <p>{t('restore-withdraws')}</p> : null}
              {asking.ended ? <p>{t('restore-ended')}</p> : null}
            </>
          }
          csrfToken={csrfToken}
          onClose={() => setAsking(null)}
          onDone={(detail) => {
            setAsking(null);
            onRestored(detail, asking.row.versionNo);
          }}
          onStale={() => router.refresh()}
        />
      )}
    </EditorCard>
  );
}
