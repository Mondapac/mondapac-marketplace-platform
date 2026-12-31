import { LoadError, PageHeader } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { BackupRunsList } from '../../../../src/backups/backup-runs-list.tsx';
import { BackupStatusCard } from '../../../../src/backups/backup-status-card.tsx';
import { BACKUPS_VIEW_PERMISSION, type BackupStatus } from '../../../../src/backups/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../../src/server/bff.ts';
import { panelConfig } from '../../../../src/server/config.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { localZone } from '../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('backups');
  return { title: t('title') };
}

/** Audit Logs > Backups: how the automatic backups of the server stand, and the log of their runs. */
export default async function BackupsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const allowed = session.permissionKeys.includes(BACKUPS_VIEW_PERMISSION);
  const [status, mode, host] = allowed
    ? await Promise.all([
        serverGet<BackupStatus>('security/admin/backups/status'),
        serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
        headers(),
      ])
    : [{ kind: 'forbidden' as const }];
  if (status.kind === 'signed-out') redirect('/session-ended');
  return (
    <AdminShell session={session} activeId="backups" title={t('backups.title')}>
      <PageHeader title={t('backups.title')} className="mb-4" />
      {status.kind === 'forbidden' ? (
        <p className="text-fg-muted">{t('backups.no-access')}</p>
      ) : (
        <div className="flex flex-col gap-6">
          {status.kind === 'ok' ? (
            <BackupStatusCard initial={status.body} />
          ) : (
            <LoadError
              className=""
              message={t('backups.status.unavailable')}
              retryLabel={t('load.retry')}
            />
          )}
          <BackupRunsList
            zone={localZone(session.timezone, session.marketTimezone)}
            paging={mode?.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next'}
            accountId={session.accountId}
            marketId={panelHostFor(panelConfig(), host?.get('host') ?? null)?.marketId ?? ''}
            csrfToken={session.csrfToken}
          />
        </div>
      )}
    </AdminShell>
  );
}
