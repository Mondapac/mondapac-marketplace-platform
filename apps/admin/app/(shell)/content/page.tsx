import { Banner, LinkButton, LoadError, PageHeader } from '@mondapac/ui';
import { headers } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { ContentNoAccess } from '../../../src/content/content-no-access.tsx';
import {
  NEW_PAGE_PATH,
  PAGE_ARCHIVE_PERMISSION,
  PAGE_CREATE_PERMISSION,
  PAGE_EDIT_PERMISSION,
  PAGE_READ_PERMISSION,
} from '../../../src/content/pages/page-types.ts';
import { PagesList } from '../../../src/content/pages/pages-list.tsx';
import { SLIDE_READ_PERMISSION } from '../../../src/content/slides/slide-types.ts';
import { panelHostFor } from '../../../src/server/bff.ts';
import { panelConfig } from '../../../src/server/config.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';
import { localZone } from '../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('content');
  return { title: t('pages.title') };
}

/** Content opens on Pages; a role that can read slides only goes straight to Sliders. */
export default async function ContentPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken, accountId, timezone, marketTimezone } = gate.session;
  if (!permissionKeys.includes(PAGE_READ_PERMISSION)) {
    if (permissionKeys.includes(SLIDE_READ_PERMISSION)) redirect('/content/sliders');
    return <ContentNoAccess session={gate.session} />;
  }
  // List paging (settings): page numbers only when the Market says so; unreadable means Previous and next.
  const mode = await serverGet<{ readonly listPaging: string }>('settings/admin/list-paging');
  const paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  const canEdit = permissionKeys.includes(PAGE_EDIT_PERMISSION);
  const title = t('content.pages.title');
  return (
    <AdminShell session={gate.session} activeId="content" title={title}>
      <PageHeader title={title} className="mb-4" />
      {canEdit ? null : <Banner tone="info">{t('content.pages.list.read-only')}</Banner>}
      <PagesList
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        csrfToken={csrfToken}
        zone={localZone(timezone, marketTimezone)}
        canEdit={canEdit}
        canCreate={permissionKeys.includes(PAGE_CREATE_PERMISSION)}
        canArchive={permissionKeys.includes(PAGE_ARCHIVE_PERMISSION)}
        storefrontOrigin={panelConfig().storefrontOrigin ?? null}
        heading={
          permissionKeys.includes(PAGE_CREATE_PERMISSION) ? (
            <LinkButton href={NEW_PAGE_PATH}>{t('content.pages.list.new')}</LinkButton>
          ) : null
        }
      />
    </AdminShell>
  );
}
