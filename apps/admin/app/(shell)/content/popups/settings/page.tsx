import { LoadError, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ContentNoAccess } from '../../../../../src/content/content-no-access.tsx';
import { PopupSettingsPanel } from '../../../../../src/content/popups/popup-settings-panel.tsx';
import {
  POPUP_SETTINGS_API_PATH,
  type PopupSettings,
} from '../../../../../src/content/popups/popup-settings.ts';
import { POPUP_READ_PERMISSION, gatesOf } from '../../../../../src/content/popups/popup-types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations('content');
  return { title: t('popups.settings.title') };
}

/** Popups › Settings: the switch, the rest after a close and the cart rule, for every popup. */
export default async function PopupSettingsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken } = gate.session;
  if (!permissionKeys.includes(POPUP_READ_PERMISSION)) {
    return <ContentNoAccess session={gate.session} activeId="popups" />;
  }
  const title = t('content.popups.settings.title');
  const read = await serverGet<PopupSettings>(POPUP_SETTINGS_API_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  return (
    <AdminShell session={gate.session} activeId="popups" title={title}>
      {read.kind === 'ok' ? (
        <PopupSettingsPanel
          initial={read.body}
          gates={gatesOf(permissionKeys)}
          csrfToken={csrfToken}
        />
      ) : (
        <SettingsPage title={title}>
          <LoadError
            message={t('content.popups.settings.load-failed')}
            retryLabel={t('load.retry')}
            className="flex flex-col items-start gap-3"
          />
        </SettingsPage>
      )}
    </AdminShell>
  );
}
