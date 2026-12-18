import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { SocialMediaPanel } from '../../../../../src/social-media/social-media-panel.tsx';
import {
  SOCIAL_MEDIA_MANAGE_PERMISSION,
  SOCIAL_MEDIA_PATH,
  SOCIAL_MEDIA_VIEW_PERMISSION,
  socialMediaAnswerOf,
} from '../../../../../src/social-media/types.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { SettingsShell } from '../../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('social-media-settings.title') };
}

/** Settings › Storefront › Social media: the footer networks, their links and the company ABN. */
export default async function SocialMediaSettingsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('social-media-settings.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="social-media" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(SOCIAL_MEDIA_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('social-media-settings.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const read = await serverGet<unknown>(SOCIAL_MEDIA_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  const answer = read.kind === 'ok' ? socialMediaAnswerOf(read.body) : null;
  if (answer === null) {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('social-media-settings.load-failed')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <SocialMediaPanel
      initial={answer}
      canManage={permissionKeys.includes(SOCIAL_MEDIA_MANAGE_PERMISSION)}
      csrfToken={csrfToken}
    />,
  );
}
