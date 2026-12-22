import { LoadError, PageHeader } from '@mondapac/ui';
import { headers } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import { ContentNoAccess } from '../../../../src/content/content-no-access.tsx';
import { SHOWCASE_READ_PERMISSION } from '../../../../src/content/showcases/showcase-types.ts';
import { ShowcasesView } from '../../../../src/content/showcases/showcases-view.tsx';
import { panelHostFor } from '../../../../src/server/bff.ts';
import { panelConfig } from '../../../../src/server/config.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { localZone } from '../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('content');
  return { title: t('showcases.title') };
}

export default async function ShowcasesPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken, accountId, timezone, marketTimezone } = gate.session;
  if (!permissionKeys.includes(SHOWCASE_READ_PERMISSION)) {
    return <ContentNoAccess session={gate.session} activeId="showcases" />;
  }
  // List paging (settings): page numbers only when the Market says so; unreadable means Previous and next.
  const mode = await serverGet<{ readonly listPaging: string }>('settings/admin/list-paging');
  const paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  const title = t('content.showcases.title');
  return (
    <AdminShell session={gate.session} activeId="showcases" title={title}>
      <PageHeader title={title} className="mb-4" />
      <ShowcasesView
        permissionKeys={permissionKeys}
        csrfToken={csrfToken}
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        zone={localZone(timezone, marketTimezone)}
      />
    </AdminShell>
  );
}
