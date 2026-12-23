import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { AdminAlertsPanel } from '../../../../src/alerts-settings/admin-alerts-panel.tsx';
import {
  ADMIN_ALERTS_MANAGE_PERMISSION,
  ADMIN_ALERTS_PATH,
  ADMIN_ALERTS_VIEW_PERMISSION,
  alertsAnswerOf,
} from '../../../../src/alerts-settings/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('admin-alerts-settings.title') };
}

/** Settings › Admins and roles › Admin alerts: which notifications of this panel ring as urgent. */
export default async function AdminAlertsSettingsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('admin-alerts-settings.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="admin-alerts" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(ADMIN_ALERTS_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('admin-alerts-settings.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const read = await serverGet<unknown>(ADMIN_ALERTS_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  const answer = read.kind === 'ok' ? alertsAnswerOf(read.body) : null;
  if (answer === null) {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('alerts-settings.load-failed')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <AdminAlertsPanel
      initial={answer}
      canManage={permissionKeys.includes(ADMIN_ALERTS_MANAGE_PERMISSION)}
      csrfToken={csrfToken}
    />,
  );
}
