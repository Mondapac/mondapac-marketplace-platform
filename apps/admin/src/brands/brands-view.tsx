'use client';

import {
  Banner,
  LinkButton,
  Menu,
  PageHeader,
  WIDE_QUERY,
  toast,
  useMediaQuery,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import type { ListPagingMode } from '../shared/paged-list/types.ts';
import { BrandArchiveDialog } from './brand-archive-dialog.tsx';
import { BrandBulkDialog } from './brand-bulk-dialog.tsx';
import { BrandConfirmDialog } from './brand-confirm-dialog.tsx';
import { BrandMergeDialog } from './brand-merge-dialog.tsx';
import { BrandRestoreDialog } from './brand-restore-dialog.tsx';
import { BrandsList, type RowDialog } from './brands-list.tsx';
import {
  API_QUEUE,
  API_UNLINKED,
  DUPLICATES_PATH,
  NEW_BRAND_PATH,
  UNLINKED_PATH,
  type BrandLanguage,
  type QueueBody,
} from './types.ts';
import { useBrandLanguages } from './use-brand-languages.ts';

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
  languages: readLanguages,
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
  /** The Market's languages as read on the server; null when they could not be read. */
  readonly languages: readonly BrandLanguage[] | null;
}) {
  const { languages } = useBrandLanguages(readLanguages, true);
  const t = useTranslations('brands');
  const [duplicates, setDuplicates] = useState<number | null>(null);
  const [unlinked, setUnlinked] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<RowDialog | null>(null);
  const [refresh, setRefresh] = useState(0);
  // Below 640 px the header keeps one row: Unlinked names and Duplicates move into ⋯.
  const wide = useMediaQuery(WIDE_QUERY);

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
  // A decision was made (or taken back): the list and the header's numbers are read again.
  const changed = useCallback(() => {
    setNotice(null);
    refreshAll();
  }, [refreshAll]);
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

  const unlinkedLabel =
    unlinked === null ? t('unlinked.button') : t('unlinked.button-count', { count: unlinked });
  const duplicatesLabel =
    duplicates === null ? t('duplicates') : t('duplicates-count', { count: duplicates });
  const actions = wide ? (
    <>
      <LinkButton variant="secondary" href={UNLINKED_PATH}>
        {unlinkedLabel}
      </LinkButton>
      <LinkButton variant="secondary" href={DUPLICATES_PATH}>
        {duplicatesLabel}
      </LinkButton>
      {canEdit ? <LinkButton href={NEW_BRAND_PATH}>{t('new')}</LinkButton> : null}
    </>
  ) : (
    <>
      {canEdit ? <LinkButton href={NEW_BRAND_PATH}>{t('new-short')}</LinkButton> : null}
      <Menu
        label={t('more-pages')}
        items={[
          {
            id: 'unlinked',
            label: unlinkedLabel,
            onSelect: () => window.location.assign(UNLINKED_PATH),
          },
          {
            id: 'duplicates',
            label: duplicatesLabel,
            onSelect: () => window.location.assign(DUPLICATES_PATH),
          },
        ]}
      />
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
        languages={languages}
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
            {dialog?.kind === 'archive' ? (
              <BrandArchiveDialog
                rows={dialog.rows}
                showNote={dialog.ticked}
                csrfToken={csrfToken}
                onClose={close}
                onDone={(count) =>
                  toast.success(t('done.archive', { count, name: dialog.rows[0]?.name ?? '' }))
                }
                onFinished={changed}
              />
            ) : null}
            {dialog?.kind === 'merge' ? (
              <BrandMergeDialog
                rows={dialog.rows}
                initialTargetId={dialog.targetId ?? ''}
                showNote={dialog.ticked}
                csrfToken={csrfToken}
                onClose={close}
                onFinished={changed}
              />
            ) : null}
            {dialog?.kind === 'restore' ? (
              <BrandRestoreDialog
                brand={dialog.brand}
                csrfToken={csrfToken}
                onClose={close}
                onStale={stale}
                onDone={() => {
                  close();
                  changed();
                }}
                onMerge={(targetId) =>
                  setDialog({ kind: 'merge', rows: [dialog.brand], ticked: false, targetId })
                }
              />
            ) : null}
            {dialog?.kind === 'bulk' ? (
              <BrandBulkDialog
                kind={dialog.action}
                rows={dialog.rows}
                csrfToken={csrfToken}
                onClose={close}
                onFinished={changed}
              />
            ) : null}
          </>
        }
      />
    </div>
  );
}
