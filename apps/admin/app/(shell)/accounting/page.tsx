import { LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { startAccountingOverview } from '../../../src/accounting/overview-load.ts';
import { AccountingOverview } from '../../../src/accounting/overview.tsx';
import { OVERVIEW_PERMISSIONS } from '../../../src/accounting/types.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { requireSession } from '../../../src/server/session.ts';
import { localZone } from '../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('accounting.title') };
}

/**
 * The accounting Overview (accounting PR 2.1): opens with any key of the money pages; every part
 * needs the key of its own read and streams in on its own.
 */
export default async function AccountingOverviewPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  const title = t('accounting.title');
  if (gate.kind === 'unavailable') {
    // No session, so no shell; the page still has its heading.
    return (
      <div className="flex flex-col gap-4 p-4">
        <PageHeader title={title} />
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      </div>
    );
  }
  const { session } = gate;
  const mayOpen = session.permissionKeys.some((key) => OVERVIEW_PERMISSIONS.includes(key));
  return (
    <AdminShell session={session} activeId="accounting-overview" title={title}>
      <PageHeader title={title} className="mb-4" />
      {mayOpen ? (
        <AccountingOverview
          sources={startAccountingOverview(session)}
          permissionKeys={session.permissionKeys}
          zone={localZone(session.timezone, session.marketTimezone)}
        />
      ) : (
        <>
          <p className="text-fg-muted">{t('accounting.no-access')}</p>
          <p className="mt-4">
            <a className="font-medium text-link underline" href="/">
              {t('accounting.back-home')}
            </a>
          </p>
        </>
      )}
    </AdminShell>
  );
}
