import { LoadError, SettingsPage } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { GstStatus } from '../../../../src/gst-status/gst-status.tsx';
import { loadGstStatusPage } from '../../../../src/server/gst-status-page.ts';
import { SettingsNoAccess } from '../../../../src/settings/settings-no-access.tsx';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('gst-status.title') };
}

/** Settings › Store › GST status: what the store told us, and the form to report a change. */
export default async function GstStatusPage() {
  const t = await getTranslations();
  const page = await loadGstStatusPage();
  if (page.kind === 'unavailable') {
    // Without a session the shell cannot be drawn: the plain error is all there is.
    if (page.session === undefined)
      return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
    // Only the data failed: keep the settings layout (sub-navigation, breadcrumb, page title).
    return (
      <SettingsShell session={page.session} linkId="gst-status" title={t('gst-status.title')}>
        <SettingsPage title={t('gst-status.title')}>
          <LoadError
            title={t('settings.load-error.title', { page: t('gst-status.title') })}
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
      <SettingsShell session={page.session} linkId="gst-status" title={t('gst-status.title')}>
        <SettingsNoAccess
          pageTitle={t('gst-status.title')}
          permissionKeys={page.session.permissionKeys}
          title={t('gst-status.no-access.title')}
          body={t('gst-status.no-access.body')}
          labels={{ settings: t('settings.sub.back'), home: t('settings.back-home') }}
        />
      </SettingsShell>
    );
  }
  return (
    <SettingsShell session={page.session} linkId="gst-status" title={t('gst-status.title')}>
      <GstStatus
        view={page.view}
        today={page.today}
        supportEmail={page.supportEmail}
        csrfToken={page.session.csrfToken}
      />
    </SettingsShell>
  );
}
