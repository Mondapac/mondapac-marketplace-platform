import { LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { FeatureSetsView } from '../../../../src/attributes/feature-sets-view.tsx';
import { EDIT_PERMISSION, VIEW_PERMISSION } from '../../../../src/attributes/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { requireSession } from '../../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('attributes.feature-sets.title') };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const one = (value: string | readonly string[] | undefined): string | undefined =>
  typeof value === 'string' ? value : undefined;

/**
 * Catalogue > Feature sets (after Attributes): the feature sets of the Market and the chosen set's
 * groups and attributes. `?id=` opens one set. The same permission as Attributes
 * (`catalog.attribute.view`); an admin with `catalog.attribute.edit` edits.
 */
export default async function FeatureSetsPage({
  searchParams,
}: {
  readonly searchParams?: Promise<{ readonly id?: string | readonly string[] }>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const rawId = one(((await searchParams) ?? {}).id);
  const selectedId = rawId !== undefined && UUID.test(rawId) ? rawId : null;
  const title = t('attributes.feature-sets.title');
  const { permissionKeys, csrfToken } = gate.session;
  return (
    <AdminShell session={gate.session} activeId="feature-sets" title={title}>
      <PageHeader title={title} />
      {permissionKeys.includes(VIEW_PERMISSION) ? (
        <FeatureSetsView
          canEdit={permissionKeys.includes(EDIT_PERMISSION)}
          csrfToken={csrfToken}
          initialId={selectedId}
        />
      ) : (
        <>
          <p className="mt-4 text-fg-muted">{t('attributes.feature-sets.no-access')}</p>
          <p className="mt-4">
            <a className="font-medium text-link underline" href="/">
              {t('attributes.back-home')}
            </a>
          </p>
        </>
      )}
    </AdminShell>
  );
}
