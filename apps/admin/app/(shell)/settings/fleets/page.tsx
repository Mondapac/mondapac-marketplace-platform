import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { FleetSelectionPanel } from '../../../../src/fleet-selection/fleet-selection-panel.tsx';
import {
  COURIERS_MANAGE_PERMISSION,
  COURIERS_PATH,
  COURIERS_VIEW_PERMISSION,
  courierSwitchesOf,
} from '../../../../src/fleet-selection/couriers.ts';
import {
  FLEET_MANAGE_PERMISSION,
  FLEET_SELECTION_PATH,
  FLEET_VIEW_PERMISSION,
  type Selection,
} from '../../../../src/fleet-selection/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('fleets.title') };
}

export default async function FleetSelectionPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('fleets.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="fleets" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(FLEET_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        pageTitle={title}
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('fleets.permission-view'),
        })}
        backHref="/settings"
        backLabel={t('settings.sub.back')}
      />,
    );
  }
  // The couriers' switches are for the people of the Connections page; without an answer the page
  // shows the rest.
  const [read, switches] = await Promise.all([
    serverGet<Selection>(FLEET_SELECTION_PATH),
    permissionKeys.includes(COURIERS_VIEW_PERMISSION) ? serverGet<unknown>(COURIERS_PATH) : null,
  ]);
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind !== 'ok') {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          title={t('settings.load-error.title', { page: title })}
          message={t('settings.load-error.body')}
          retryLabel={t('load.retry')}
          className="w-full"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <FleetSelectionPanel
      initial={read.body}
      couriers={switches?.kind === 'ok' ? courierSwitchesOf(switches.body) : null}
      canSwitchCouriers={permissionKeys.includes(COURIERS_MANAGE_PERMISSION)}
      canManage={permissionKeys.includes(FLEET_MANAGE_PERMISSION)}
      csrfToken={csrfToken}
    />,
  );
}
