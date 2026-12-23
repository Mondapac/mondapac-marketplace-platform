import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { SiteSearchPanel } from '../../../../../src/site-search/site-search-panel.tsx';
import {
  SEARCH_SETTINGS_MANAGE_PERMISSION,
  SEARCH_SETTINGS_PATH,
  SEARCH_SETTINGS_VIEW_PERMISSION,
  searchSettingsAnswerOf,
} from '../../../../../src/site-search/types.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { SettingsShell } from '../../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('site-search-settings.title') };
}

/** Settings › Storefront › Site search: the popular searches of the buyer site. */
export default async function SiteSearchSettingsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('site-search-settings.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="site-search" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(SEARCH_SETTINGS_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('site-search-settings.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const read = await serverGet<unknown>(SEARCH_SETTINGS_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  const answer = read.kind === 'ok' ? searchSettingsAnswerOf(read.body) : null;
  if (answer === null) {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('site-search-settings.load-failed')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <SiteSearchPanel
      initial={answer}
      canManage={permissionKeys.includes(SEARCH_SETTINGS_MANAGE_PERMISSION)}
      csrfToken={csrfToken}
    />,
  );
}
