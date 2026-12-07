import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { MembershipPlansPanel } from '../../../../src/memberships/plans-panel.tsx';
import {
  MEMBERSHIPS_MANAGE_PERMISSION,
  MEMBERSHIPS_VIEW_PERMISSION,
  OVERRIDES_PATH,
  PLANS_PATH,
  type Overrides,
  type Plans,
} from '../../../../src/memberships/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';
import { displayZone } from '../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('memberships.title') };
}

export default async function MembershipPlansSettingsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('memberships.title');
  const { permissionKeys, csrfToken, timezone } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="membership-plans" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(MEMBERSHIPS_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('memberships.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const [plans, overrides] = await Promise.all([
    serverGet<Plans>(PLANS_PATH),
    serverGet<Overrides>(OVERRIDES_PATH),
  ]);
  if (plans.kind === 'signed-out' || overrides.kind === 'signed-out') redirect('/session-ended');
  if (plans.kind !== 'ok') {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('memberships.unavailable')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <MembershipPlansPanel
      initialPlans={plans.body}
      initialOverrides={overrides.kind === 'ok' ? overrides.body : null}
      canManage={permissionKeys.includes(MEMBERSHIPS_MANAGE_PERMISSION)}
      csrfToken={csrfToken}
      zone={displayZone(timezone)}
    />,
  );
}
