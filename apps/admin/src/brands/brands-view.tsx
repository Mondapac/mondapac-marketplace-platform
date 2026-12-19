'use client';

import { Banner, Button, LinkButton, PageHeader, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import type { ListPagingMode } from '../shared/paged-list/types.ts';
import { BrandBulkDialog } from './brand-bulk-dialog.tsx';
import { BrandConfirmDialog } from './brand-confirm-dialog.tsx';
import { BrandFormDialog } from './brand-form-dialog.tsx';
import { BrandsList, type RowDialog } from './brands-list.tsx';
import { API_QUEUE, DUPLICATES_PATH, type QueueBody } from './types.ts';

/**
 * The brands of the platform (shared by every Market): one list (Active, Proposed, Archived, All; a
 * super list). The header carries Duplicates (n), which opens the merge queue on a page of its own,
 * and New brand. A holder of `catalog.brand.edit` also gets the bulk decisions and the writes in the
 * row Actions menu; a reader gets the list and no actions. Every decision is confirmed in a dialog
 * and checked again by the API.
 */
export function BrandsView({
  title,
  canEdit,
  csrfToken,
  paging,
  accountId,
  marketId,
  zone,
  storefrontOrigin,
}: {
  /** The page's h1; the header buttons sit in its row. */
  readonly title: string;
  readonly canEdit: boolean;
  readonly csrfToken: string;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  /** The IANA zone of the table's times and of the Created presets. */
  readonly zone: string;
  /** The storefront's origin for «View on site», or null. */
  readonly storefrontOrigin: string | null;
}) {
  const t = useTranslations('brands');
  const [duplicates, setDuplicates] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<RowDialog | null>(null);
  const [refresh, setRefresh] = useState(0);

  // How many groups of possible duplicates wait: the number on the header button.
  const fetchDuplicates = useCallback(async () => {
    const result = await callApi<QueueBody>('GET', API_QUEUE);
    if (!result.ok) {
      if (result.failure.status === 401) window.location.assign('/session-ended');
      setDuplicates(null);
      return;
    }
    setDuplicates(result.body.groups.length);
  }, []);

  useEffect(() => {
    void fetchDuplicates();
  }, [fetchDuplicates]);

  const refreshAll = useCallback(() => {
    setRefresh((value) => value + 1);
    void fetchDuplicates();
  }, [fetchDuplicates]);

  const close = () => setDialog(null);
  // The brand changed or vanished meanwhile: close, say so, and read the list again.
  const stale = () => {
    close();
    setNotice(t('stale'));
    refreshAll();
  };
  const done = (message: string) => {
    close();
    setNotice(null);
    toast.success(message);
    refreshAll();
  };

  const actions = (
    <>
      <LinkButton variant="secondary" href={DUPLICATES_PATH}>
        {duplicates === null ? t('duplicates') : t('duplicates-count', { count: duplicates })}
      </LinkButton>
      {canEdit ? <Button onClick={() => setDialog({ kind: 'form' })}>{t('new')}</Button> : null}
    </>
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={title} />
      {notice === null ? null : <Banner tone="info">{notice}</Banner>}
      <BrandsList
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        zone={zone}
        csrfToken={csrfToken}
        refreshKey={refresh}
        onOpen={setDialog}
        canEdit={canEdit}
        storefrontOrigin={storefrontOrigin}
        onCreate={() => setDialog({ kind: 'form' })}
        headerAction={actions}
        dialogs={
          <>
            {dialog?.kind === 'form' ? (
              <BrandFormDialog
                {...(dialog.brand === undefined ? {} : { brand: dialog.brand })}
                csrfToken={csrfToken}
                onClose={close}
                onStale={stale}
                onSaved={(brand) => {
                  const created = dialog.brand === undefined;
                  done(t(created ? 'done.created' : 'done.saved', { name: brand.name }));
                }}
              />
            ) : null}
            {dialog?.kind === 'confirm' ? (
              <BrandConfirmDialog
                kind={dialog.action}
                brand={dialog.brand}
                csrfToken={csrfToken}
                onClose={close}
                onStale={stale}
                onDone={(brand) => done(t(`done.${dialog.action}`, { name: brand.name }))}
              />
            ) : null}
            {dialog?.kind === 'bulk' ? (
              <BrandBulkDialog
                kind={dialog.action}
                rows={dialog.rows}
                csrfToken={csrfToken}
                onClose={close}
                onFinished={() => {
                  setNotice(null);
                  refreshAll();
                }}
              />
            ) : null}
          </>
        }
      />
    </div>
  );
}
