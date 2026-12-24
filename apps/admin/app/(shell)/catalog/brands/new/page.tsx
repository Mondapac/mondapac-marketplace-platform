import { LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { BrandPage } from '../../../../../src/brands/brand-page.tsx';
import { readBrandLanguages } from '../../../../../src/brands/read-brand-languages.ts';
import { EDIT_PERMISSION, NAME_MAX, READ_PERMISSION } from '../../../../../src/brands/types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { panelConfig } from '../../../../../src/server/config.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { localZone } from '../../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('brands.page.title-new') };
}

/** A new brand (brands v2 phase 2): the brand page, empty. Needs the read and the edit key. */
export default async function NewBrandPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken, timezone, marketTimezone } = gate.session;
  // «Create brand…» on the Unlinked names page: the typed name and its key (checked by the API).
  const params = await searchParams;
  const name = typeof params.name === 'string' ? params.name.trim().slice(0, NAME_MAX) : '';
  const nameKey = typeof params.fromUnlinked === 'string' ? params.fromUnlinked : '';
  const fromName = name !== '' && /^[\p{L}\p{N}]{1,480}$/u.test(nameKey) ? { name, nameKey } : null;
  const title = t('brands.title');
  if (!permissionKeys.includes(READ_PERMISSION) || !permissionKeys.includes(EDIT_PERMISSION)) {
    return (
      <AdminShell session={gate.session} activeId="brands" title={title}>
        <PageHeader title={title} className="mb-4" />
        <p className="text-fg-muted">{t('brands.no-access')}</p>
      </AdminShell>
    );
  }
  const languages = await readBrandLanguages();
  return (
    <AdminShell session={gate.session} activeId="brands" title={title}>
      <BrandPage
        brand={null}
        canEdit
        csrfToken={csrfToken}
        zone={localZone(timezone, marketTimezone)}
        storefrontOrigin={panelConfig().storefrontOrigin ?? null}
        languages={languages}
        fromName={fromName}
        initialTab={typeof params.tab === 'string' ? params.tab : null}
      />
    </AdminShell>
  );
}
