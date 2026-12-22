'use client';

import { Banner, Button, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ListPagingMode } from '../../shared/paged-list/types.ts';
import { ShowcaseBulkDialog } from './showcase-bulk-dialog.tsx';
import {
  ShowcaseConfirmDialog,
  ShowcaseCreateDialog,
  ShowcasePublishDialog,
} from './showcase-dialogs.tsx';
import { ShowcasesList, type ShowcaseDialog } from './showcases-list.tsx';
import { SHOWCASE_PAGE_READY, SHOWCASE_TRANSLATE_PERMISSION, gatesOf } from './showcase-types.ts';

/**
 * The showcases of the Market (design v5): a super list with New showcase (a holder of
 * `storefront.showcase.edit`) in the title row, and the commands of each row (Publish, Pause,
 * Resume, Copy, Archive) behind one dialog. Editing lives on the showcase's own page.
 */
export function ShowcasesView({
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
  const t = useTranslations('content.showcases');
  const gates = gatesOf(permissionKeys);
  const [dialog, setDialog] = useState<ShowcaseDialog | null>(null);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const close = () => setDialog(null);
  const reload = () => setRefresh((value) => value + 1);
  // The showcase changed or vanished meanwhile: close, say so, and read the list again.
  const stale = () => {
    close();
    setNotice(t('list.stale'));
    reload();
  };

  return (
    <div className="flex flex-col gap-4">
      {notice === null ? null : <Banner tone="info">{notice}</Banner>}
      <ShowcasesList
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        zone={zone}
        csrfToken={csrfToken}
        gates={gates}
        onOpen={setDialog}
        refreshKey={refresh}
        headerAction={
          gates.edit && SHOWCASE_PAGE_READY ? (
            <Button onClick={() => setCreating(true)}>{t('new')}</Button>
          ) : null
        }
        dialogs={
          <>
            {creating ? (
              <ShowcaseCreateDialog csrfToken={csrfToken} onClose={() => setCreating(false)} />
            ) : null}
            {dialog !== null && 'showcase' in dialog && dialog.kind === 'publish' ? (
              <ShowcasePublishDialog
                showcase={{ id: dialog.showcase.id, name: dialog.showcase.internalName }}
                csrfToken={csrfToken}
                onClose={close}
                onStale={stale}
                canTranslate={permissionKeys.includes(SHOWCASE_TRANSLATE_PERMISSION)}
                onDone={(detail) => {
                  close();
                  setNotice(null);
                  toast.success(t('list.done.publish', { name: detail.internalName }));
                  reload();
                }}
              />
            ) : null}
            {dialog !== null && 'showcase' in dialog && dialog.kind !== 'publish' ? (
              <ShowcaseConfirmDialog
                kind={dialog.kind}
                showcase={{ id: dialog.showcase.id, name: dialog.showcase.internalName }}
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
            {dialog !== null && 'showcases' in dialog ? (
              <ShowcaseBulkDialog
                kind={dialog.kind === 'bulk-pause' ? 'pause' : 'archive'}
                showcases={dialog.showcases}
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
