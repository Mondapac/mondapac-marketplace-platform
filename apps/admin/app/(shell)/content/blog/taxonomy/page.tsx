import { LoadError, PageHeader } from '@mondapac/ui';
import { headers } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import {
  BLOG_MEDIA_EDIT_PERMISSION,
  BLOG_READ_PERMISSION,
  BLOG_TAXONOMY_PERMISSION,
} from '../../../../../src/blog/types.ts';
import { TaxonomyView } from '../../../../../src/blog/taxonomy/taxonomy-view.tsx';
import { ContentNoAccess } from '../../../../../src/content/content-no-access.tsx';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../../../src/server/bff.ts';
import { panelConfig } from '../../../../../src/server/config.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { localZone } from '../../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('blog.taxonomy');
  return { title: t('title') };
}

export default async function BlogTaxonomyPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const tab = (await searchParams).tab === 'tags' ? 'tags' : 'categories';
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken, accountId, timezone, marketTimezone } = gate.session;
  if (!permissionKeys.includes(BLOG_READ_PERMISSION)) {
    return <ContentNoAccess session={gate.session} />;
  }
  // The Tags super list follows List paging (settings): page numbers only when the Market says so;
  // unreadable means Previous and next. Read only for that tab.
  let paging: 'pages' | 'prev-next' = 'prev-next';
  let marketId = '';
  if (tab === 'tags') {
    const mode = await serverGet<{ readonly listPaging: string }>('settings/admin/list-paging');
    paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
    marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  }
  const title = t('blog.taxonomy.title');
  return (
    <AdminShell session={gate.session} activeId="blog" title={title}>
      <div className="mb-4">
        <PageHeader title={title} />
      </div>
      <TaxonomyView
        canEdit={permissionKeys.includes(BLOG_TAXONOMY_PERMISSION)}
        canUpload={permissionKeys.includes(BLOG_MEDIA_EDIT_PERMISSION)}
        csrfToken={csrfToken}
        tab={tab}
        tagsList={{ paging, accountId, marketId, zone: localZone(timezone, marketTimezone) }}
      />
    </AdminShell>
  );
}
