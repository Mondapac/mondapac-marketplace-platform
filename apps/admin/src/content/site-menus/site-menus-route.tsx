import { LoadError, PageHeader } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { AdminShell } from '../../server/admin-shell.tsx';
import { serverGet } from '../../server/server-fetch.ts';
import { requireSession } from '../../server/session.ts';
import { localZone } from '../../shared/format.ts';
import { ContentNoAccess } from '../content-no-access.tsx';
import { BrowseMenuEditor } from './browse-menu-editor.tsx';
import { LeftMenuEditor } from './left-menu-editor.tsx';
import {
  MEGA_MENU_READ_PERMISSION,
  SITE_MENUS_API_PATH,
  SITE_MENU_READ_PERMISSION,
  siteMenuApiPath,
  siteMenuGatesOf,
  type BrowseMenuView,
  type LeftMenuView,
  type SiteMenu,
  type SiteMenuList,
} from './site-menu-types.ts';
import { SiteMenusList } from './site-menus-list.tsx';

/**
 * CMS › Menus, the list of the two site menus or one menu's editor: the gate (the read
 * permission of the older form), the read and the screen. The edit and publish keys only turn the
 * controls on; the API checks them.
 */
export async function SiteMenusRoute({ menu }: { readonly menu?: SiteMenu }) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, timezone, marketTimezone, csrfToken } = gate.session;
  if (!permissionKeys.includes(SITE_MENU_READ_PERMISSION)) {
    return <ContentNoAccess session={gate.session} activeId="menus" />;
  }
  const zone = localZone(timezone, marketTimezone);
  const megaMenusLink = permissionKeys.includes(MEGA_MENU_READ_PERMISSION);
  let content = null;
  if (menu === undefined) {
    const read = await serverGet<SiteMenuList>(SITE_MENUS_API_PATH);
    if (read.kind === 'signed-out') redirect('/session-ended');
    if (read.kind === 'ok') {
      content = <SiteMenusList list={read.body} zone={zone} megaMenusLink={megaMenusLink} />;
    }
  } else {
    const read = await serverGet<LeftMenuView | BrowseMenuView>(siteMenuApiPath(menu));
    if (read.kind === 'signed-out') redirect('/session-ended');
    if (read.kind === 'ok') {
      const shared = {
        gates: siteMenuGatesOf(permissionKeys),
        csrfToken,
        zone,
        megaMenusLink,
      };
      // A new key after a refresh shows the menu as it is now.
      content =
        read.body.menu === 'browse' ? (
          <BrowseMenuEditor key={read.body.version} view={read.body} {...shared} />
        ) : (
          <LeftMenuEditor key={read.body.version} view={read.body} {...shared} />
        );
    }
  }
  const title = t(
    menu === undefined ? 'content.site-menus.title' : `content.site-menus.${menu}.title`,
  );
  return (
    <AdminShell session={gate.session} activeId="menus" title={title}>
      {content ?? (
        <>
          <PageHeader title={title} className="mb-4" />
          <LoadError message={t('content.unavailable')} retryLabel={t('load.retry')} />
        </>
      )}
    </AdminShell>
  );
}
