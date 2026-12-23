'use client';

import { Banner, LinkButton, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import type { ListPagingMode } from '../../shared/paged-list/types.ts';
import { PopupBulkDialog } from './popup-bulk-dialog.tsx';
import { PopupConfirmDialog } from './popup-dialogs.tsx';
import { SavedPopupPreview } from './popup-preview-window.tsx';
import { POPUP_SETTINGS_PATH } from './popup-settings.ts';
import { PopupsList, type PopupDialog } from './popups-list.tsx';
import { NEW_POPUP_PATH, gatesOf } from './popup-types.ts';

/**
 * The popups of the Market (john 3 Dec): a super list with New popup (a holder of
 * `storefront.popup.edit`) in the title row, and the commands of each row (Pause, Resume,
 * Archive) behind one confirmation. Editing and the two-person approval live on the popup's page.
 */
export function PopupsView({
  permissionKeys,
  csrfToken,
  paging,
  off = false,
  accountId,
  marketId,
  zone,
}: {
  readonly permissionKeys: readonly string[];
  readonly csrfToken: string;
  readonly paging: ListPagingMode;
  /** Popups are turned off on the buyer site: Live rows are not shown to buyers. */
  readonly off?: boolean;
  readonly accountId: string;
  readonly marketId: string;
  readonly zone: string;
}) {
  const t = useTranslations('content.popups');
  const gates = gatesOf(permissionKeys);
  const [dialog, setDialog] = useState<PopupDialog | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const close = () => setDialog(null);
  const reload = () => setRefresh((value) => value + 1);
  // The popup changed or vanished meanwhile: close, say so, and read the list again.
  const stale = () => {
    close();
    setNotice(t('list.stale'));
    reload();
  };

  return (
    <div className="flex flex-col gap-4">
      {off ? (
        <Banner tone="attention">
          {t('off')}{' '}
          <Link className="font-medium text-link underline" href={POPUP_SETTINGS_PATH}>
            {t('off-settings')}
          </Link>
        </Banner>
      ) : null}
      {notice === null ? null : <Banner tone="info">{notice}</Banner>}
      <PopupsList
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        zone={zone}
        csrfToken={csrfToken}
        gates={gates}
        onOpen={setDialog}
        refreshKey={refresh}
        headerAction={
          <>
            <LinkButton variant="secondary" href={POPUP_SETTINGS_PATH}>
              {t('settings.link')}
            </LinkButton>
            {gates.edit ? <LinkButton href={NEW_POPUP_PATH}>{t('new')}</LinkButton> : null}
          </>
        }
        dialogs={
          <>
            {dialog?.kind === 'preview' ? (
              <SavedPopupPreview popup={dialog.popup} csrfToken={csrfToken} onClose={close} />
            ) : null}
            {dialog !== null && dialog.kind !== 'preview' && 'popup' in dialog ? (
              <PopupConfirmDialog
                kind={dialog.kind}
                open
                popup={{ id: dialog.popup.id, name: dialog.popup.internalName }}
                csrfToken={csrfToken}
                onClose={close}
                onStale={stale}
                onDone={(detail) => {
                  const kind = dialog.kind;
                  close();
                  setNotice(null);
                  toast.success(t(`list.done.${kind}`, { name: detail.internalName }));
                  reload();
                }}
              />
            ) : null}
            {dialog !== null && 'popups' in dialog ? (
              <PopupBulkDialog
                kind={dialog.kind === 'bulk-pause' ? 'pause' : 'archive'}
                popups={dialog.popups}
                csrfToken={csrfToken}
                onClose={close}
                onFinished={() => {
                  setNotice(null);
                  reload();
                }}
              />
            ) : null}
          </>
        }
      />
    </div>
  );
}
