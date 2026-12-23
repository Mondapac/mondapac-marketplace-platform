import { LoadError, SettingsPage } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { OrderAlerts } from '../../../../src/order-alerts/order-alerts.tsx';
import { loadOrderAlertsPage } from '../../../../src/server/order-alerts-page.ts';
import { SettingsNoAccess } from '../../../../src/settings/settings-no-access.tsx';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('order-alerts.title') };
}

/** Settings › Store › Order alerts: how the shop, and this device, ring for a new order. */
export default async function OrderAlertsPage() {
  const t = await getTranslations();
  const page = await loadOrderAlertsPage();
  if (page.kind === 'unavailable') {
    // Without a session the shell cannot be drawn: the plain error is all there is.
    if (page.session === undefined)
      return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
    // Only the data failed: keep the settings layout (sub-navigation, breadcrumb, page title).
    return (
      <SettingsShell session={page.session} linkId="order-alerts" title={t('order-alerts.title')}>
        <SettingsPage title={t('order-alerts.title')}>
          <LoadError
            title={t('settings.load-error.title', { page: t('order-alerts.title') })}
            message={t('settings.load-error.body')}
            retryLabel={t('load.retry')}
            className="w-full"
          />
        </SettingsPage>
      </SettingsShell>
    );
  }
  if (page.kind === 'no-access') {
    return (
      <SettingsShell session={page.session} linkId="order-alerts" title={t('order-alerts.title')}>
        <SettingsNoAccess
          pageTitle={t('order-alerts.title')}
          permissionKeys={page.session.permissionKeys}
          title={t('order-alerts.no-access.title')}
          body={t('order-alerts.no-access.body')}
          labels={{ settings: t('settings.sub.back'), home: t('settings.back-home') }}
        />
      </SettingsShell>
    );
  }
  return (
    <SettingsShell session={page.session} linkId="order-alerts" title={t('order-alerts.title')}>
      <OrderAlerts
        initial={page.view}
        lastChanged={page.lastChanged}
        csrfToken={page.session.csrfToken}
        canEdit={page.canEdit}
        hearsOrders={page.hearsOrders}
        push={page.push}
      />
    </SettingsShell>
  );
}
