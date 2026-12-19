import { LoadError, PageHeader } from '@mondapac/ui';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { AttributeDetailPage } from '../../../../../src/attributes/attribute-detail-page.tsx';
import {
  EDIT_PERMISSION,
  RESTRUCTURE_PERMISSION,
  VIEW_PERMISSION,
} from '../../../../../src/attributes/types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../../../src/server/bff.ts';
import { panelConfig } from '../../../../../src/server/config.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('attributes.title') };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** One attribute (super list phase 2, list 5): its details, values, uses and history. */
export default async function AttributePage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly attributeId: string }>;
  readonly searchParams?: Promise<{ readonly edit?: string | readonly string[] }>;
}) {
  const { attributeId } = await params;
  const startEditing = (await searchParams)?.edit === '1';
  if (!UUID.test(attributeId)) notFound();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  // List paging (settings): page numbers only when the Market says so; unreadable means Previous and next.
  const mode = await serverGet<{ readonly listPaging: string }>('settings/admin/list-paging');
  const paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  const title = t('attributes.title');
  const { permissionKeys, csrfToken } = gate.session;
  return (
    <AdminShell session={gate.session} activeId="attributes" title={title}>
      <PageHeader title={title} />
      {permissionKeys.includes(VIEW_PERMISSION) ? (
        <AttributeDetailPage
          attributeId={attributeId}
          canEdit={permissionKeys.includes(EDIT_PERMISSION)}
          canRestructure={permissionKeys.includes(RESTRUCTURE_PERMISSION)}
          csrfToken={csrfToken}
          changesList={{ paging, accountId: gate.session.accountId, marketId, csrfToken }}
          startEditing={startEditing}
        />
      ) : (
        <>
          <p className="mt-4 text-fg-muted">{t('attributes.no-access')}</p>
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
