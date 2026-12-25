import { LoadError, PageHeader } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { CertificatesTabs } from '../../../../src/certificates/tabs.tsx';
import { TypesToolbar } from '../../../../src/certificates/type-registry/types-toolbar.tsx';
import { TypesTable } from '../../../../src/certificates/type-registry/types-table.tsx';
import {
  API_TYPES,
  TYPE_EDIT_PERMISSION,
  TYPE_VIEW_PERMISSION,
  type TypeList,
} from '../../../../src/certificates/type-registry/types.ts';
import { ISSUER_VIEW_PERMISSION } from '../../../../src/certificates/issuers/types.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('certificates.types.title') };
}

/** Certificates > Types (certificates design CA4): the certificate types of the Market. */
export default async function TypesPage({
  searchParams,
}: {
  readonly searchParams?: Promise<{ readonly closed?: string | readonly string[] }>;
} = {}) {
  const closed = (await searchParams)?.closed === 'true';
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('certificates.title');
  const keys = gate.session.permissionKeys;
  const shell = (body: React.ReactNode) => (
    <AdminShell session={gate.session} activeId="certificates" title={title}>
      <PageHeader title={title} className="mb-4" />
      {body}
    </AdminShell>
  );
  const message = (key: 'no-access' | 'unavailable') =>
    key === 'unavailable' ? (
      <LoadError
        className="flex flex-col items-start gap-3"
        message={t('certificates.types.unavailable')}
        retryLabel={t('load.retry')}
      />
    ) : (
      <>
        <p className="text-fg-muted">{t('certificates.types.no-access')}</p>
        <p className="mt-4">
          <a className="font-medium text-link underline" href="/">
            {t('certificates.queue.back-home')}
          </a>
        </p>
      </>
    );
  if (!keys.includes(TYPE_VIEW_PERMISSION)) return shell(message('no-access'));
  const result = await serverGet<TypeList>(closed ? `${API_TYPES}?closed=true` : API_TYPES);
  if (result.kind === 'signed-out') redirect('/session-ended');
  if (result.kind === 'forbidden') return shell(message('no-access'));
  if (result.kind !== 'ok') return shell(message('unavailable'));
  return shell(
    <div className="flex flex-col gap-4">
      <CertificatesTabs active="types" permissionKeys={keys} />
      <TypesToolbar canEdit={keys.includes(TYPE_EDIT_PERMISSION)} closed={closed} />
      <TypesTable rows={result.body.items} canViewIssuers={keys.includes(ISSUER_VIEW_PERMISSION)} />
    </div>,
  );
}
