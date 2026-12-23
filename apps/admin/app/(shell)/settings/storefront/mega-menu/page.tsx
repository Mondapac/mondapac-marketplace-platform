import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import {
  MENU_SETTINGS_API_PATH,
  type MenuSettings,
} from '../../../../../src/content/mega-menus/menu-settings-types.ts';
import {
  MENU_PUBLISH_PERMISSION,
  MENU_READ_PERMISSION,
} from '../../../../../src/content/mega-menus/menu-types.ts';
import { MenuSettingsPanel } from '../../../../../src/content/mega-menus/settings-panel.tsx';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { SettingsShell } from '../../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('mega-menu-settings.title') };
}

/** Settings › Storefront › Mega menu: the switch and the default menu. */
export default async function MegaMenuSettingsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('mega-menu-settings.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="mega-menu" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(MENU_READ_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('mega-menu-settings.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const read = await serverGet<MenuSettings>(MENU_SETTINGS_API_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind !== 'ok') {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('mega-menu-settings.load-failed')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <MenuSettingsPanel
      initial={read.body}
      canPublish={permissionKeys.includes(MENU_PUBLISH_PERMISSION)}
      csrfToken={csrfToken}
    />,
  );
}
