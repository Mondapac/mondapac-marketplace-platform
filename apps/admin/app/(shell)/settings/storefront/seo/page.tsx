import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import {
  SEO_EDIT_PERMISSION,
  SEO_ICON_PATH,
  SEO_MANAGE_PERMISSION,
  SEO_PATH,
  SEO_VIEW_PERMISSION,
  iconIdOf,
  seoAnswerOf,
} from '../../../../../src/seo/types.ts';
import { SeoPanel } from '../../../../../src/seo/seo-panel.tsx';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { SettingsShell } from '../../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('seo-settings.title') };
}

/** Settings › Storefront › SEO: how the buyer site appears in search and when it is shared. */
export default async function SeoSettingsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('seo-settings.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="seo" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(SEO_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('seo-settings.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const [seo, icon] = await Promise.all([
    serverGet<unknown>(SEO_PATH),
    serverGet<unknown>(SEO_ICON_PATH),
  ]);
  if (seo.kind === 'signed-out' || icon.kind === 'signed-out') redirect('/session-ended');
  const answer = seo.kind === 'ok' ? seoAnswerOf(seo.body) : null;
  const iconId = icon.kind === 'ok' ? iconIdOf(icon.body) : undefined;
  if (answer === null || iconId === undefined) {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('seo-settings.load-failed')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <SeoPanel
      initial={{ seo: answer, iconId }}
      canEdit={permissionKeys.includes(SEO_EDIT_PERMISSION)}
      canManage={permissionKeys.includes(SEO_MANAGE_PERMISSION)}
      csrfToken={csrfToken}
    />,
  );
}
