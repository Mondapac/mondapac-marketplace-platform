'use client';

import { Banner, LinkButton, PageRowActions, SegmentedControl, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { usePathname, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import type { ListPagingMode } from '../../shared/paged-list/types.ts';
import { PopupBulkDialog } from './popup-bulk-dialog.tsx';
import { PopupConfirmDialog } from './popup-dialogs.tsx';
import { SavedPopupPreview } from './popup-preview-window.tsx';
import { PopupsCalendar } from './popups-calendar.tsx';
import { PopupsList, type PopupDialog } from './popups-list.tsx';
import { NEW_POPUP_PATH, gatesOf } from './popup-types.ts';

/**
 * The popups of the Market (john 3 Dec): a super list with New popup (a holder of
 * `storefront.popup.edit`) in the title row, and the commands of each row (Pause, Resume,
 * Archive) behind one confirmation. List and Calendar show the same popups two ways (popup upgrade
 * PR 3.6); the address keeps the choice, so coming back from a popup opens the same one. Editing and the two-person approval live on the popup's page.
 */
export function PopupsView({
  permissionKeys,
  csrfToken,
  paging,
  accountId,
  marketId,
  zone,
}: {
  readonly permissionKeys: readonly string[];
  readonly csrfToken: string;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly zone: string;
}) {
  const t = useTranslations('content.popups');
  const gates = gatesOf(permissionKeys);
  const [dialog, setDialog] = useState<PopupDialog | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const pathname = usePathname();
  const [show, setShow] = useState<'list' | 'calendar'>(
    useSearchParams().get('show') === 'calendar' ? 'calendar' : 'list',
  );
  const choose = (value: string) => {
    const next = value === 'calendar' ? 'calendar' : 'list';
    setShow(next);
    window.history.replaceState(
      null,
      '',
      next === 'calendar' ? `${pathname}?show=calendar` : pathname,
    );
  };
  const actions = (
    <>
      <SegmentedControl
        label={t('show.label')}
        value={show}
        options={[
          { value: 'list', label: t('show.list') },
          { value: 'calendar', label: t('show.calendar') },
        ]}
        onChange={choose}
      />
      {gates.edit ? <LinkButton href={NEW_POPUP_PATH}>{t('new')}</LinkButton> : null}
    </>
  );
  const close = () => setDialog(null);
  const reload = () => setRefresh((value) => value + 1);
  // The popup changed or vanished meanwhile: close, say so, and read the list again.
  const stale = () => {
    close();
    setNotice(t('list.stale'));
    reload();
  };

  if (show === 'calendar') {
    return (
      <div className="flex flex-col gap-4">
        <PageRowActions>{actions}</PageRowActions>
        <PopupsCalendar zone={zone} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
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
        headerAction={actions}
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
      <p className="m-0 text-sm text-fg-muted">{t('list.approximate')}</p>
    </div>
  );
}
