import { LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { UnlinkedView } from '../../../../../src/brands/unlinked-view.tsx';
import { EDIT_PERMISSION, READ_PERMISSION } from '../../../../../src/brands/types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../../../src/server/bff.ts';
import { panelConfig } from '../../../../../src/server/config.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('brands.unlinked.title') };
}

/** Brand names sellers typed that match no brand (brands v2 phase 3), as a super list. */
export default async function UnlinkedBrandNamesPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  // List paging (settings): page numbers only when the Market says so; unreadable means Previous and next.
  const mode = await serverGet<{ readonly listPaging: string }>('settings/admin/list-paging');
  const paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  const title = t('brands.unlinked.title');
  const { permissionKeys, csrfToken } = gate.session;
  return (
    <AdminShell session={gate.session} activeId="brands" title={title}>
      {permissionKeys.includes(READ_PERMISSION) ? (
        <UnlinkedView
          title={title}
          canEdit={permissionKeys.includes(EDIT_PERMISSION)}
          csrfToken={csrfToken}
          paging={paging}
          accountId={gate.session.accountId}
          marketId={marketId}
        />
      ) : (
        <>
          <PageHeader title={title} className="mb-4" />
          <p className="text-fg-muted">{t('brands.no-access')}</p>
          <p className="mt-4">
            <a className="font-medium text-link underline" href="/">
              {t('brands.back-home')}
            </a>
          </p>
        </>
      )}
    </AdminShell>
  );
}
