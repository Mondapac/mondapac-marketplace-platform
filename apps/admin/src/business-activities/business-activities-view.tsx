'use client';

import { Banner, Button, LinkButton, toast } from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ListPagingMode } from '../shared/paged-list/types.ts';
import { ActivityRetireDialog } from './activity-retire-dialog.tsx';
import { ActivitiesList, type ActivityDialog } from './activities-list.tsx';
import { REQUESTS_PATH } from './requests/types.ts';
import { NEW_ACTIVITY_PATH, type Locales } from './types.ts';
import { localizedEntry } from '../shared/localized.ts';

/**
 * The business activities of the Market (Grocery, Butcher, ...) as a super list. A holder of
 * `catalog.business-activity.edit` also gets New activity, the row Actions menu (Edit, View
 * sellers, Activate, Deactivate…, Delete…) and the bulk actions; a reader gets the list and no
 * actions. A row opens the activity's own page (`activity-page.tsx`). A holder of
 * `sellers.business-activity.view` also gets Requests (n), the sellers' change requests.
 */
export function BusinessActivitiesView({
  canEdit,
  csrfToken,
  paging,
  accountId,
  marketId,
  zone,
  openRequests = null,
}: {
  readonly canEdit: boolean;
  readonly csrfToken: string;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  /** The IANA zone of the table's times and of the Created presets. */
  readonly zone: string;
  /**
   * The open change requests of the Market for Requests (n): null hides the button (no view key),
   * `unknown` shows it without a count (the count could not be read).
   */
  readonly openRequests?: number | 'unknown' | null;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('business-activities');
  const router = useRouter();
  const [locales, setLocales] = useState<Locales | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<ActivityDialog | null>(null);
  const [refresh, setRefresh] = useState(0);

  const close = () => setDialog(null);
  const reload = () => setRefresh((value) => value + 1);

  return (
    <div className="flex flex-col gap-4">
      {notice === null ? null : <Banner tone="info">{notice}</Banner>}
      <ActivitiesList
        canEdit={canEdit}
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        zone={zone}
        csrfToken={csrfToken}
        onOpen={setDialog}
        onLocales={setLocales}
        refreshKey={refresh}
        headerAction={
          <>
            {openRequests === null ? null : (
              <LinkButton variant="secondary" href={REQUESTS_PATH}>
                {openRequests === 'unknown'
                  ? t('requests-button-plain')
                  : t('requests-button', { count: openRequests })}
              </LinkButton>
            )}
            {canEdit && locales !== null ? (
              <Button onClick={() => router.push(NEW_ACTIVITY_PATH)}>{t('new')}</Button>
            ) : null}
          </>
        }
        dialogs={
          <>
            {dialog?.kind === 'retire' ? (
              <ActivityRetireDialog
                action={dialog.action}
                rows={dialog.rows}
                nameOf={(row) => localizedEntry(row.names, pageLocale)?.text ?? row.code}
                csrfToken={csrfToken}
                onClose={close}
                onChanged={(changed, partial) => {
                  if (!partial) close();
                  setNotice(null);
                  toast.success(t(`done.${dialog.action}`, { count: changed }));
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
