import { LoadError, SettingsPage } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { SellerTermsPage } from '../../../../src/seller-terms/seller-terms-page.tsx';
import { loadSellerTermsPage } from '../../../../src/server/seller-terms-page.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';
import { SettingsNoAccess } from '../../../../src/settings/settings-no-access.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('seller-terms.title') };
}

/** Settings › Store › Seller terms: read them, and accept a new version (the owner only). */
export default async function SellerTermsSettingsPage() {
  const t = await getTranslations();
  const page = await loadSellerTermsPage();
  const title = t('seller-terms.title');
  if (page.kind === 'unavailable') {
    if (page.session === undefined)
      return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
    return (
      <SettingsShell session={page.session} linkId="seller-terms" title={title}>
        <SettingsPage title={title}>
          <LoadError
            title={t('settings.load-error.title', { page: title })}
            message={t('settings.load-error.body')}
            retryLabel={t('load.retry')}
            className="w-full"
          />
        </SettingsPage>
      </SettingsShell>
    );
  }
  return (
    <SettingsShell session={page.session} linkId="seller-terms" title={title}>
      {page.kind === 'no-access' ? (
        <SettingsNoAccess
          pageTitle={title}
          permissionKeys={page.session.permissionKeys}
          title={t('seller-terms.no-access.title')}
          body={t('seller-terms.no-access.body')}
          labels={{ settings: t('settings.sub.back'), home: t('settings.back-home') }}
        />
      ) : (
        <SellerTermsPage
          terms={page.terms}
          asked={page.asked}
          now={page.now}
          csrfToken={page.session.csrfToken}
        />
      )}
    </SettingsShell>
  );
}
