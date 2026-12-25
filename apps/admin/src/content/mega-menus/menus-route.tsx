import { LoadError, PageHeader } from '@mondapac/ui';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { READ_PERMISSION as BRANDS_READ_PERMISSION } from '../../brands/types.ts';
import { AdminShell } from '../../server/admin-shell.tsx';
import { panelHostFor } from '../../server/bff.ts';
import { panelConfig } from '../../server/config.ts';
import { serverGet } from '../../server/server-fetch.ts';
import { requireSession } from '../../server/session.ts';
import { LIST_PERMISSION as SELLERS_VIEW_PERMISSION } from '../../sellers/types.ts';
import { localZone } from '../../shared/format.ts';
import { ContentNoAccess } from '../content-no-access.tsx';
import {
  MENU_PAGES_API_PATH,
  MENU_SETTINGS_API_PATH,
  type MenuPages,
  type MenuSettings,
} from './menu-settings-types.ts';
import { MenuEditor } from './menu-editor.tsx';
import {
  MENUS_API_PATH,
  MENU_READ_PERMISSION,
  menuApiPath,
  menuGatesOf,
  type MenuList,
  type MenuView,
} from './menu-types.ts';
import { MenusList } from './menus-list.tsx';
import { ShownOn } from './shown-on.tsx';

/**
 * CMS › Mega menus, the list or one menu (`menuId`, on one of its tabs): the gate (the read permission), the read and
 * the screen. The edit, publish and upload keys only turn the controls on; the API checks them.
 */
export async function MenusRoute({
  menuId,
  tab = 'items',
}: {
  readonly menuId?: string;
  readonly tab?: 'items' | 'shown-on';
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, timezone, marketTimezone, csrfToken } = gate.session;
  if (!permissionKeys.includes(MENU_READ_PERMISSION)) {
    return <ContentNoAccess session={gate.session} activeId="mega-menus" />;
  }
  const screen = {
    gates: menuGatesOf(permissionKeys),
    csrfToken,
    zone: localZone(timezone, marketTimezone),
  };
  let content = null;
  if (menuId === undefined) {
    const read = await serverGet<MenuList>(MENUS_API_PATH);
    if (read.kind === 'signed-out') redirect('/session-ended');
    if (read.kind === 'ok') content = <MenusList list={read.body} {...screen} />;
  } else if (tab === 'shown-on') {
    const id = encodeURIComponent(menuId);
    const [menu, settings, pages] = await Promise.all([
      serverGet<MenuView>(menuApiPath(id)),
      serverGet<MenuSettings>(MENU_SETTINGS_API_PATH),
      serverGet<MenuPages>(`${MENU_PAGES_API_PATH}?menuId=${id}`),
    ]);
    if ([menu, settings, pages].some((read) => read.kind === 'signed-out')) {
      redirect('/session-ended');
    }
    if (menu.kind === 'not-found') notFound();
    if (menu.kind === 'ok' && settings.kind === 'ok' && pages.kind === 'ok') {
      const { id: ownId, name, status, published } = menu.body;
      content = (
        <ShownOn
          key={`${ownId}:${pages.body.version}`}
          menu={{ id: ownId, name, status, published }}
          settings={settings.body}
          pages={pages.body}
          // Each list of the Add pages dialog has its own key at the API.
          access={{
            pages: screen.gates.canEdit,
            sellers: permissionKeys.includes(SELLERS_VIEW_PERMISSION),
            brands: permissionKeys.includes(BRANDS_READ_PERMISSION),
          }}
          canPublish={screen.gates.canPublish}
          csrfToken={csrfToken}
        />
      );
    }
  } else {
    const read = await serverGet<MenuView>(menuApiPath(encodeURIComponent(menuId)));
    if (read.kind === 'signed-out') redirect('/session-ended');
    // An unknown id, an archived menu and a menu of another Market look the same.
    if (read.kind === 'not-found') notFound();
    if (read.kind === 'ok') {
      const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
      content = (
        <MenuEditor
          // A new key after a refresh shows the menu as it is now.
          key={`${read.body.id}:${read.body.version}:${read.body.name}`}
          view={read.body}
          marketId={marketId}
          {...screen}
        />
      );
    }
  }
  const title = t('content.mega-menus.title');
  return (
    <AdminShell session={gate.session} activeId="mega-menus" title={title}>
      {content ?? (
        <>
          <PageHeader title={title} className="mb-4" />
          <LoadError message={t('content.unavailable')} retryLabel={t('load.retry')} />
        </>
      )}
    </AdminShell>
  );
}
