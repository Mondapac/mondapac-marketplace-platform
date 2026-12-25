import { LoadError, PageHeader } from '@mondapac/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { AdminShell } from '../../server/admin-shell.tsx';
import { serverGet } from '../../server/server-fetch.ts';
import { requireSession } from '../../server/session.ts';
import { localZone } from '../../shared/format.ts';
import { SLIDE_EDIT_PERMISSION, SLIDE_READ_PERMISSION } from '../slides/slide-types.ts';
import {
  SHOWCASE_EDIT_PERMISSION,
  SHOWCASE_PUBLISH_PERMISSION,
  SHOWCASE_READ_PERMISSION,
} from '../showcases/showcase-types.ts';
import { MENU_PUBLISH_PERMISSION, MENU_READ_PERMISSION } from '../mega-menus/menu-types.ts';
import { ContentNoAccess } from '../content-no-access.tsx';
import { PREVIEW_FRAME_PATH, previewFrameSource } from '../../server/security-headers.ts';
import { PreviewFrameOrigin } from './page-preview.tsx';
import { PageContent } from './page-content.tsx';
import { PageVersions } from './page-versions.tsx';
import { PageSettings } from './page-settings.tsx';
import {
  PAGE_ARCHIVE_PERMISSION,
  PAGE_CREATE_PERMISSION,
  PAGE_STATS_PERMISSION,
  PAGE_EDIT_PERMISSION,
  PAGE_LAYOUT_MANAGE_PERMISSION,
  PAGE_PUBLISH_PERMISSION,
  PAGE_READ_PERMISSION,
  PAGES_API_PATH,
  type PageDetail,
} from './page-types.ts';

/**
 * One page of the page editor, on the tab it is opened on: the gate (the read permission), the
 * read of the page, and the Content, Settings or Versions tab. The edit permission only turns the controls
 * on; an unknown page, the navigation page (it has its own tab) and a page of another Market look
 * the same: not found.
 */
export async function PageRoute({
  page,
  tab,
}: {
  readonly page: string;
  readonly tab: 'content' | 'settings' | 'versions';
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, timezone, marketTimezone, csrfToken } = gate.session;
  if (!permissionKeys.includes(PAGE_READ_PERMISSION)) {
    return <ContentNoAccess session={gate.session} />;
  }
  if (page === 'navigation') notFound();
  const read = await serverGet<PageDetail>(`${PAGES_API_PATH}/${encodeURIComponent(page)}`);
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind === 'not-found') notFound();
  const title = t('content.title');
  if (read.kind !== 'ok') {
    return (
      <AdminShell session={gate.session} activeId="content" title={title}>
        <PageHeader title={title} className="mb-4" />
        <LoadError message={t('content.unavailable')} retryLabel={t('load.retry')} />
      </AdminShell>
    );
  }
  const body = read.body;
  const canEdit = permissionKeys.includes(PAGE_EDIT_PERMISSION);
  const canPublish = permissionKeys.includes(PAGE_PUBLISH_PERMISSION);
  const canArchive = permissionKeys.includes(PAGE_ARCHIVE_PERMISSION);
  const zone = localZone(timezone, marketTimezone);
  // More menu: Duplicate needs the create key, Save as layout its own key (page editor PR 3.1).
  const starts = {
    copy: permissionKeys.includes(PAGE_CREATE_PERMISSION),
    saveLayout: permissionKeys.includes(PAGE_LAYOUT_MANAGE_PERMISSION),
  };
  // Publish lists the page's showcases (read key) and ticks drafts to go live too (publish key).
  const showcases = {
    read: permissionKeys.includes(SHOWCASE_READ_PERMISSION),
    publish: permissionKeys.includes(SHOWCASE_PUBLISH_PERMISSION),
    sliders: permissionKeys.includes(SLIDE_READ_PERMISSION),
  };
  // The Settings tab also shows and changes the page's mega menu (its own two keys).
  const menu = {
    read: permissionKeys.includes(MENU_READ_PERMISSION),
    publish: permissionKeys.includes(MENU_PUBLISH_PERMISSION),
  };
  // A new key after a refresh shows the page as it is now (a refused change that found it changed).
  const key = `${body.updatedAt}:${body.draft.updatedAt}:${body.publishedVersionNo}:${body.status}`;
  return (
    <AdminShell session={gate.session} activeId="content" title={title}>
      {/* The page preview frames only the origin the panel's policy allows on these pages. */}
      <PreviewFrameOrigin
        origin={previewFrameSource(PREVIEW_FRAME_PATH, process.env['PANEL_STOREFRONT_ORIGIN'])}
      >
        {tab === 'content' ? (
          <PageContent
            key={key}
            page={body}
            canEdit={canEdit}
            canPublish={canPublish}
            canArchive={canArchive}
            showcases={showcases}
            starts={starts}
            canConvert={permissionKeys.includes(SHOWCASE_EDIT_PERMISSION)}
            canConvertToSlider={permissionKeys.includes(SLIDE_EDIT_PERMISSION)}
            canReadShowcases={permissionKeys.includes(SHOWCASE_READ_PERMISSION)}
            canReadSlides={permissionKeys.includes(SLIDE_READ_PERMISSION)}
            canUpload={permissionKeys.includes(SLIDE_EDIT_PERMISSION)}
            canReadStats={permissionKeys.includes(PAGE_STATS_PERMISSION)}
            csrfToken={csrfToken}
            zone={zone}
          />
        ) : tab === 'settings' ? (
          <PageSettings
            key={key}
            page={body}
            menu={menu}
            canEdit={canEdit}
            canPublish={canPublish}
            canArchive={canArchive}
            showcases={showcases}
            starts={starts}
            csrfToken={csrfToken}
            zone={zone}
          />
        ) : (
          <PageVersions
            key={key}
            page={body}
            canEdit={canEdit}
            canPublish={canPublish}
            canArchive={canArchive}
            showcases={showcases}
            starts={starts}
            csrfToken={csrfToken}
            zone={zone}
          />
        )}
      </PreviewFrameOrigin>
    </AdminShell>
  );
}
