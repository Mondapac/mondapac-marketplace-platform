import { LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../../src/server/bff.ts';
import { panelConfig } from '../../../../src/server/config.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { ProductsList } from '../../../../src/catalog/products-list.tsx';
import {
  brandNameFromLink,
  filtersFromLink,
  VIEW_PERMISSION,
} from '../../../../src/catalog/products-types.ts';
import { localZone } from '../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('catalog.products.title') };
}

export default async function ProductsPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const params = await searchParams;
  const title = t('catalog.products.title');
  const allowed = gate.session.permissionKeys.includes(VIEW_PERMISSION);
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  // List paging (settings): page numbers only when the Market says so; Previous and next otherwise.
  const mode = await serverGet<{ readonly listPaging: string }>('settings/admin/list-paging');
  const paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  return (
    <AdminShell session={gate.session} activeId="products" title={title}>
      {/* A visible page title, like the other admin lists; the tabs follow it. */}
      <PageHeader title={title} className="mb-4" />
      {allowed ? (
        <ProductsList
          accountId={gate.session.accountId}
          marketId={marketId}
          timeZone={localZone(gate.session.timezone, gate.session.marketTimezone)}
          permissionKeys={gate.session.permissionKeys}
          csrfToken={gate.session.csrfToken}
          paging={paging}
          linkFilters={filtersFromLink(params)}
          brandName={brandNameFromLink(params)}
        />
      ) : (
        <>
          <p className="text-fg-muted">{t('catalog.products.no-access')}</p>
          <p className="mt-4">
            <a className="font-medium text-link underline" href="/">
              {t('catalog.products.back-home')}
            </a>
          </p>
        </>
      )}
    </AdminShell>
  );
}
