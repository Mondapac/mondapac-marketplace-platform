import { LoadError } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { FeatureSetPage } from '../../../../../src/attributes/feature-set-page.tsx';
import { EDIT_PERMISSION, VIEW_PERMISSION } from '../../../../../src/attributes/types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { requireSession } from '../../../../../src/server/session.ts';

function decodeCode(code: string): string {
  try {
    return decodeURIComponent(code);
  } catch {
    return code;
  }
}

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('attributes.feature-sets.title') };
}

/**
 * Catalogue > Feature sets > one set, full width: the editor (or, without edit permission, the
 * read-only table). The page names the set by its code; the title row is drawn by the editor.
 */
export default async function FeatureSetEditPage({
  params,
}: {
  readonly params: Promise<{ readonly code: string }>;
}) {
  const { code } = await params;
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('attributes.feature-sets.title');
  const { permissionKeys, csrfToken } = gate.session;
  return (
    <AdminShell session={gate.session} activeId="feature-sets" title={title}>
      {permissionKeys.includes(VIEW_PERMISSION) ? (
        <FeatureSetPage
          code={decodeCode(code)}
          canEdit={permissionKeys.includes(EDIT_PERMISSION)}
          csrfToken={csrfToken}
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
