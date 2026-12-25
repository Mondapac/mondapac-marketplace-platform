import { LoadError, SettingsPage } from '@mondapac/ui';
import { getLocale, getTranslations } from 'next-intl/server';
import { SettingsNoAccess } from '../../../../src/settings/settings-no-access.tsx';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';
import { loadStoreProfilePage } from '../../../../src/server/store-profile-page.ts';
import { StoreProfile } from '../../../../src/store-profile/store-profile.tsx';
import { STORE_PROFILE_EDIT_PERMISSION } from '../../../../src/store-profile/types.ts';
import {
  REQUEST_CHANGE_QUERY,
  REQUEST_CHANGE_VALUE,
} from '../../../../src/store-profile/business-activities.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('store-profile.title') };
}

export default async function StoreProfilePage({
  searchParams,
}: {
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}) {
  const t = await getTranslations();
  const page = await loadStoreProfilePage();
  const query = await searchParams;
  if (page.kind === 'unavailable') {
    const error = (
      <LoadError
        title={t('store-profile.error.unavailable')}
        message={t('settings.load-error.body')}
        retryLabel={t('load.retry')}
        className="w-full"
      />
    );
    // Only the profile failed: keep the settings layout (sub-navigation, breadcrumb, page title).
    if (page.session === undefined)
      return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
    return (
      <SettingsShell session={page.session} linkId="store-profile" title={t('store-profile.title')}>
        <SettingsPage title={t('store-profile.title')}>{error}</SettingsPage>
      </SettingsShell>
    );
  }
  if (page.kind === 'no-access') {
    return (
      <SettingsShell session={page.session} linkId="store-profile" title={t('store-profile.title')}>
        <SettingsNoAccess
          pageTitle={t('store-profile.title')}
          permissionKeys={page.session.permissionKeys}
          title={t('store-profile.no-access.title')}
          body={t('store-profile.no-access.body')}
          labels={{ settings: t('settings.sub.back'), home: t('settings.back-home') }}
        />
      </SettingsShell>
    );
  }
  return (
    <SettingsShell session={page.session} linkId="store-profile" title={t('store-profile.title')}>
      <StoreProfile
        initial={page.view}
        claimTerms={page.claimTerms}
        settings={page.settings}
        allergens={page.allergens}
        allergenGroups={page.allergenGroups}
        csrfToken={page.session.csrfToken}
        canEdit={page.session.permissionKeys.includes(STORE_PROFILE_EDIT_PERMISSION)}
        activities={page.activities}
        beforeApproval={page.beforeApproval}
        locale={await getLocale()}
        requestChange={query[REQUEST_CHANGE_QUERY] === REQUEST_CHANGE_VALUE}
      />
    </SettingsShell>
  );
}
