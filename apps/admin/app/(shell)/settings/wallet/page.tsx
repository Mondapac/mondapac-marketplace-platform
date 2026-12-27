import { getTranslations } from 'next-intl/server';
import { SettingsPanel } from '../../../../src/wallet/settings-panel.tsx';
import { LIMITS_MANAGE, SETTINGS_MANAGE, SETTINGS_VIEW } from '../../../../src/wallet/types.ts';
import { WalletPage } from '../../../../src/wallet/wallet-page.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('wallet.settings.title') };
}

export default async function WalletSwitchPage() {
  const t = await getTranslations();
  return (
    <WalletPage
      activeId="settings"
      settingsLinkId="wallet"
      title={t('wallet.settings.title')}
      anyOf={[SETTINGS_VIEW]}
      permissionLabel={t('wallet.settings.permission-view')}
      stepUpNote
      body={(session, keys) => (
        <SettingsPanel
          canManage={keys.has(SETTINGS_MANAGE)}
          canManageLimits={keys.has(LIMITS_MANAGE)}
          csrfToken={session.csrfToken}
        />
      )}
    />
  );
}
