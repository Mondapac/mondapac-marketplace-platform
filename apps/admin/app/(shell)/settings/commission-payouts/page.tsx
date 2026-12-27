import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';
import { CommissionPanel } from '../../../../src/commission-settings/commission-panel.tsx';
import {
  COMMISSION_MANAGE_PERMISSION,
  COMMISSION_PATH,
  COMMISSION_VIEW_PERMISSION,
  type CommissionPage,
} from '../../../../src/commission-settings/types.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('commission-settings.title') };
}

export default async function CommissionPayoutsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('commission-settings.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="commission-payouts" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(COMMISSION_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('commission-settings.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const read = await serverGet<CommissionPage>(COMMISSION_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind !== 'ok') {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('commission-settings.unavailable')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <CommissionPanel
      initial={read.body}
      canManage={permissionKeys.includes(COMMISSION_MANAGE_PERMISSION)}
      csrfToken={csrfToken}
    />,
  );
}
