import { LoadError, PageHeader } from '@mondapac/ui';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { AttributesView } from '../../../../src/attributes/attributes-view.tsx';
import {
  BRANDS_PATH,
  featureSetsPath,
  DECIDE_PERMISSION,
  EDIT_PERMISSION,
  RESTRUCTURE_PERMISSION,
  TABS,
  attributePath,
  VIEW_PERMISSION,
  type Tab,
} from '../../../../src/attributes/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../../src/server/bff.ts';
import { panelConfig } from '../../../../src/server/config.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { localZone } from '../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('attributes.title') };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const one = (value: string | readonly string[] | undefined): string | undefined =>
  typeof value === 'string' ? value : undefined;

/**
 * Catalogue > Attributes (attributes plan, packages A1 and A2): the attributes and feature sets of
 * the Market; an admin with `catalog.attribute.edit` adds and edits attributes. `?tab=` opens a tab (an attribute has its own page, `/catalog/attributes/<id>`). The old `?tab=feature-sets` and `?tab=brands` links go to their own pages.
 */
export default async function AttributesPage({
  searchParams,
}: {
  readonly searchParams?: Promise<{
    readonly tab?: string | readonly string[];
    readonly id?: string | readonly string[];
  }>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const query = (await searchParams) ?? {};
  const rawTab = one(query.tab);
  const rawId = one(query.id);
  const selectedId = rawId !== undefined && UUID.test(rawId) ? rawId : null;
  // Feature sets and Brands are pages of their own now: an old tab link goes there.
  if (rawTab === 'feature-sets') redirect(featureSetsPath(selectedId));
  if (rawTab === 'brands') redirect(BRANDS_PATH);
  const tab: Tab =
    rawTab !== undefined && (TABS as readonly string[]).includes(rawTab)
      ? (rawTab as Tab)
      : 'attributes';
  // An attribute has its own page now: an old `?id=` link on the Attributes tab goes there.
  if (tab === 'attributes' && selectedId !== null) redirect(attributePath(selectedId));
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
        <AttributesView
          canEdit={permissionKeys.includes(EDIT_PERMISSION)}
          canRestructure={permissionKeys.includes(RESTRUCTURE_PERMISSION)}
          csrfToken={csrfToken}
          canDecide={permissionKeys.includes(DECIDE_PERMISSION)}
          initialTab={tab}
          paging={paging}
          accountId={gate.session.accountId}
          marketId={marketId}
          zone={localZone(gate.session.timezone, gate.session.marketTimezone)}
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
