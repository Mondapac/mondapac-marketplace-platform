import { LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { BrandsView } from '../../../../src/brands/brands-view.tsx';
import { readBrandLanguages } from '../../../../src/brands/read-brand-languages.ts';
import { EDIT_PERMISSION, READ_PERMISSION } from '../../../../src/brands/types.ts';
import { panelHostFor } from '../../../../src/server/bff.ts';
import { panelConfig } from '../../../../src/server/config.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { headers } from 'next/headers';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { requireSession } from '../../../../src/server/session.ts';
import { localZone } from '../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('brands.title') };
}

export default async function BrandsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  // List paging (settings): page numbers only when the Market says so; unreadable means Previous and next.
  const canRead = gate.session.permissionKeys.includes(READ_PERMISSION);
  const [mode, languages] = await Promise.all([
    serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
    canRead ? readBrandLanguages() : null,
  ]);
  const paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  const title = t('brands.title');
  const { permissionKeys, csrfToken } = gate.session;
  return (
    <AdminShell session={gate.session} activeId="brands" title={title}>
      {canRead ? (
        <BrandsView
          title={title}
          canEdit={permissionKeys.includes(EDIT_PERMISSION)}
          csrfToken={csrfToken}
          paging={paging}
          accountId={gate.session.accountId}
          marketId={marketId}
          zone={localZone(gate.session.timezone, gate.session.marketTimezone)}
          storefrontOrigin={panelConfig().storefrontOrigin ?? null}
          languages={languages}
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
