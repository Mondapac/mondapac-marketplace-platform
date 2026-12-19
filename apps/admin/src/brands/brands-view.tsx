'use client';

import { Banner, LinkButton, PageHeader, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import type { ListPagingMode } from '../shared/paged-list/types.ts';
import { BrandBulkDialog } from './brand-bulk-dialog.tsx';
import { BrandConfirmDialog } from './brand-confirm-dialog.tsx';
import { BrandsList, type RowDialog } from './brands-list.tsx';
import {
  API_QUEUE,
  API_UNLINKED,
  DUPLICATES_PATH,
  NEW_BRAND_PATH,
  UNLINKED_PATH,
  type QueueBody,
} from './types.ts';

/**
 * The brands of the platform (shared by every Market): one list (Active, Proposed, Archived, All; a
 * super list). The header carries Unlinked names (n) (brand names sellers typed that match no
 * brand, phase 3), Duplicates (n), which opens the merge queue on a page of its own, and New brand
 * (its own page). A holder of `catalog.brand.edit` also gets the bulk decisions and the writes in the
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
  const [unlinked, setUnlinked] = useState<number | null>(null);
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

  // How many typed names wait in the Open view: the number on the Unlinked names button.
  const fetchUnlinked = useCallback(async () => {
    const result = await callApi<{ readonly openCount: number }>(
      'GET',
      `${API_UNLINKED}?page=1&pageSize=1&paging=prev-next`,
    );
    setUnlinked(result.ok ? result.body.openCount : null);
  }, []);

  useEffect(() => {
    void fetchDuplicates();
    void fetchUnlinked();
  }, [fetchDuplicates, fetchUnlinked]);

  const refreshAll = useCallback(() => {
    setRefresh((value) => value + 1);
    void fetchDuplicates();
    void fetchUnlinked();
  }, [fetchDuplicates, fetchUnlinked]);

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
      <LinkButton variant="secondary" href={UNLINKED_PATH}>
        {unlinked === null ? t('unlinked.button') : t('unlinked.button-count', { count: unlinked })}
      </LinkButton>
      <LinkButton variant="secondary" href={DUPLICATES_PATH}>
        {duplicates === null ? t('duplicates') : t('duplicates-count', { count: duplicates })}
      </LinkButton>
      {canEdit ? <LinkButton href={NEW_BRAND_PATH}>{t('new')}</LinkButton> : null}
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
        headerAction={actions}
        dialogs={
          <>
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
