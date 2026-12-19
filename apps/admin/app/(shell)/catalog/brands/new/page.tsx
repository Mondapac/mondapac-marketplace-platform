import { LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { BrandPage } from '../../../../../src/brands/brand-page.tsx';
import { EDIT_PERMISSION, READ_PERMISSION } from '../../../../../src/brands/types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { panelConfig } from '../../../../../src/server/config.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { localZone } from '../../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('brands.page.title-new') };
}

/** A new brand (brands v2 phase 2): the brand page, empty. Needs the read and the edit key. */
export default async function NewBrandPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken, timezone, marketTimezone } = gate.session;
  const title = t('brands.title');
  if (!permissionKeys.includes(READ_PERMISSION) || !permissionKeys.includes(EDIT_PERMISSION)) {
    return (
      <AdminShell session={gate.session} activeId="brands" title={title}>
        <PageHeader title={title} className="mb-4" />
        <p className="text-fg-muted">{t('brands.no-access')}</p>
      </AdminShell>
    );
  }
  return (
    <AdminShell session={gate.session} activeId="brands" title={title}>
      <BrandPage
        brand={null}
        canEdit
        csrfToken={csrfToken}
        zone={localZone(timezone, marketTimezone)}
        storefrontOrigin={panelConfig().storefrontOrigin ?? null}
      />
    </AdminShell>
  );
}
