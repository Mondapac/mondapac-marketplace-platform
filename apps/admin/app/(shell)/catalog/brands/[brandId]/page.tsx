import { LoadError, PageHeader } from '@mondapac/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { BrandPage } from '../../../../../src/brands/brand-page.tsx';
import { readBrandLanguages } from '../../../../../src/brands/read-brand-languages.ts';
import {
  API_BRANDS,
  EDIT_PERMISSION,
  READ_PERMISSION,
  type BrandDetail,
} from '../../../../../src/brands/types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { panelConfig } from '../../../../../src/server/config.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { localZone } from '../../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('brands.title') };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * One brand's page (brands v2 phase 2): editable with `catalog.brand.edit`, read-only without.
 * `?tab=` opens one of its tabs (brands upgrade 1.1).
 */
export default async function BrandDetailPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly brandId: string }>;
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { brandId } = await params;
  const { tab } = await searchParams;
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken, timezone, marketTimezone } = gate.session;
  const title = t('brands.title');
  if (!permissionKeys.includes(READ_PERMISSION)) {
    return (
      <AdminShell session={gate.session} activeId="brands" title={title}>
        <PageHeader title={title} className="mb-4" />
        <p className="text-fg-muted">{t('brands.no-access')}</p>
      </AdminShell>
    );
  }
  if (!UUID.test(brandId)) notFound();
  const [read, languages] = await Promise.all([
    serverGet<BrandDetail>(`${API_BRANDS}/${brandId}`),
    readBrandLanguages(),
  ]);
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind === 'not-found') notFound();
  if (read.kind !== 'ok') {
    return (
      <AdminShell session={gate.session} activeId="brands" title={title}>
        <PageHeader title={title} className="mb-4" />
        <LoadError message={t('brands.load-error')} retryLabel={t('load.retry')} />
      </AdminShell>
    );
  }
  return (
    <AdminShell session={gate.session} activeId="brands" title={title}>
      <BrandPage
        // A new key when the brand changed (a save, an approval): the form starts from it again.
        key={`${read.body.version}:${read.body.status}:${read.body.updatedAt}`}
        brand={read.body}
        canEdit={permissionKeys.includes(EDIT_PERMISSION)}
        csrfToken={csrfToken}
        zone={localZone(timezone, marketTimezone)}
        storefrontOrigin={panelConfig().storefrontOrigin ?? null}
        languages={languages}
        initialTab={typeof tab === 'string' ? tab : null}
      />
    </AdminShell>
  );
}
