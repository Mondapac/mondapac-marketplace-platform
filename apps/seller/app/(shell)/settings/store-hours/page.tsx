import { LoadError, SettingsPage } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { StoreHours } from '../../../../src/store-hours/store-hours.tsx';
import { loadStoreHoursPage } from '../../../../src/server/store-hours-page.ts';
import { SettingsNoAccess } from '../../../../src/settings/settings-no-access.tsx';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('store-hours.title') };
}

/** Settings › Store › Opening hours: the week, and the days that differ from it. */
export default async function StoreHoursPage() {
  const t = await getTranslations();
  const page = await loadStoreHoursPage();
  if (page.kind === 'unavailable') {
    // Without a session the shell cannot be drawn: the plain error is all there is.
    if (page.session === undefined)
      return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
    // Only the data failed: keep the settings layout (sub-navigation, breadcrumb, page title).
    return (
      <SettingsShell session={page.session} linkId="store-hours" title={t('store-hours.title')}>
        <SettingsPage title={t('store-hours.title')}>
          <LoadError
            title={t('settings.load-error.title', { page: t('store-hours.title') })}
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
      <SettingsShell session={page.session} linkId="store-hours" title={t('store-hours.title')}>
        <SettingsNoAccess
          pageTitle={t('store-hours.title')}
          permissionKeys={page.session.permissionKeys}
          title={t('store-hours.no-access.title')}
          body={t('store-hours.no-access.body')}
          labels={{ settings: t('settings.sub.back'), home: t('settings.back-home') }}
        />
      </SettingsShell>
    );
  }
  return (
    <SettingsShell session={page.session} linkId="store-hours" title={t('store-hours.title')}>
      <StoreHours
        initial={page.view}
        today={page.today}
        csrfToken={page.session.csrfToken}
        canEdit={page.canEdit}
        status={page.status}
        canClose={page.canClose}
        beforeApproval={page.beforeApproval}
      />
    </SettingsShell>
  );
}
