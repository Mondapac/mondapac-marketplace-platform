'use client';

import { Banner, LinkButton, PageHeader, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import { callApi } from '../api/client.ts';
import type { ListPagingMode } from '../shared/paged-list/types.ts';
import { brandProblemOf } from './brand-errors.ts';
import { API_UNLINKED, BRANDS_PATH, type UnlinkedNameRow } from './types.ts';
import { UnlinkedLinkDialog } from './unlinked-link-dialog.tsx';
import { UnlinkedNamesList, type UnlinkedAction } from './unlinked-names-list.tsx';

/**
 * The Unlinked names page (brands v2 phase 3): the list, the Link dialog, and Ignore / Stop ignoring
 * (reversible, so they run at once and say what changed). The header links back to Brands.
 */
export function UnlinkedView({
  title,
  canEdit,
  csrfToken,
  paging,
  accountId,
  marketId,
}: {
  readonly title: string;
  readonly canEdit: boolean;
  readonly csrfToken: string;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
}) {
  const t = useTranslations('brands.unlinked');
  const tr = useTranslations();
  const [linking, setLinking] = useState<UnlinkedNameRow | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(() => setRefresh((value) => value + 1), []);

  const ignore = useCallback(
    async (ignored: boolean, rows: readonly UnlinkedNameRow[]) => {
      if (busy || rows.length === 0) return;
      setBusy(true);
      setNotice(null);
      const result = await callApi<{ readonly changed: number; readonly skipped: number }>(
        'POST',
        `${API_UNLINKED}/ignore`,
        { ignored, nameKeys: rows.map((row) => row.nameKey) },
        csrfToken,
      );
      setBusy(false);
      if (result.ok) {
        toast.success(t(ignored ? 'ignored' : 'unignored', { count: result.body.changed }));
        reload();
        return;
      }
      if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setNotice(tr(brandProblemOf(result.failure).key));
    },
    [busy, csrfToken, reload, t, tr],
  );

  const onAction = useCallback(
    (action: UnlinkedAction) => {
      if (action.kind === 'link') setLinking(action.row);
      else void ignore(action.ignored, action.rows);
    },
    [ignore],
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={title} />
      {notice === null ? null : <Banner tone="critical">{notice}</Banner>}
      <UnlinkedNamesList
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        csrfToken={csrfToken}
        refreshKey={refresh}
        canEdit={canEdit}
        onAction={onAction}
        headerAction={
          <LinkButton variant="secondary" href={BRANDS_PATH}>
            {t('back-to-brands')}
          </LinkButton>
        }
        dialogs={
          linking === null ? null : (
            <UnlinkedLinkDialog
              row={linking}
              csrfToken={csrfToken}
              onClose={() => setLinking(null)}
              onStale={() => {
                setLinking(null);
                reload();
              }}
              onDone={(answer) => {
                setLinking(null);
                toast.success(
                  t('link.done', {
                    name: linking.name,
                    brand: answer.brand.name,
                    count: answer.productsLinked,
                  }),
                );
                reload();
              }}
            />
          )
        }
      />
    </div>
  );
}
