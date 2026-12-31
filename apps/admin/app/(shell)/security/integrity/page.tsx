import { LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { IntegrityView } from '../../../../src/audit-integrity/integrity-view.tsx';
import {
  INTEGRITY_ENDPOINT,
  VIEW_PERMISSION,
  type IntegrityStatus,
} from '../../../../src/audit-integrity/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../../src/server/bff.ts';
import { panelConfig } from '../../../../src/server/config.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { localZone } from '../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('audit-integrity');
  return { title: t('title') };
}

/** Audit Logs > Integrity: what the checks of the audit log found, and when. */
export default async function IntegrityPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const title = t('audit-integrity.title');
  const shell = (children: React.ReactNode) => (
    <AdminShell session={session} activeId="integrity" title={title}>
      {children}
    </AdminShell>
  );
  if (!session.permissionKeys.includes(VIEW_PERMISSION)) {
    return shell(
      <>
        <PageHeader title={title} className="mb-4" />
        <p className="text-fg-muted">{t('audit-integrity.no-access')}</p>
      </>,
    );
  }
  const [params, mode, host, status] = await Promise.all([
    searchParams,
    serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
    headers(),
    serverGet<IntegrityStatus>(INTEGRITY_ENDPOINT),
  ]);
  const search = new URLSearchParams(
    Object.entries(params).flatMap(([name, value]) =>
      typeof value === 'string' ? [[name, value]] : [],
    ),
  );
  return shell(
    <IntegrityView
      status={status.kind === 'ok' ? status.body : null}
      search={search.toString()}
      permissionKeys={session.permissionKeys}
      zone={localZone(session.timezone, session.marketTimezone)}
      paging={mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next'}
      accountId={session.accountId}
      marketId={panelHostFor(panelConfig(), host.get('host'))?.marketId ?? ''}
      csrfToken={session.csrfToken}
    />,
  );
}
