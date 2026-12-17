import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { AppearancePanel } from '../../../../../src/appearance/appearance-panel.tsx';
import { LOOK_PATH, lookAnswerOf } from '../../../../../src/appearance/look-types.ts';
import {
  APPEARANCE_MANAGE_PERMISSION,
  APPEARANCE_VIEW_PERMISSION,
  LOGO_PATH,
  logoAnswerOf,
} from '../../../../../src/appearance/types.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { SettingsShell } from '../../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('appearance-settings.title') };
}

/** Settings › Storefront › Appearance: the logo, colours and shape of the buyer site (fonts follow). */
export default async function AppearanceSettingsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('appearance-settings.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="appearance" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(APPEARANCE_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('appearance-settings.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const [read, readLook] = await Promise.all([
    serverGet<unknown>(LOGO_PATH),
    serverGet<unknown>(LOOK_PATH),
  ]);
  if (read.kind === 'signed-out' || readLook.kind === 'signed-out') redirect('/session-ended');
  const answer = read.kind === 'ok' ? logoAnswerOf(read.body) : null;
  const look = readLook.kind === 'ok' ? lookAnswerOf(readLook.body) : null;
  if (answer === null || look === null) {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('appearance-settings.load-failed')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <AppearancePanel
      initial={answer}
      initialLook={look}
      canManage={permissionKeys.includes(APPEARANCE_MANAGE_PERMISSION)}
      csrfToken={csrfToken}
    />,
  );
}
