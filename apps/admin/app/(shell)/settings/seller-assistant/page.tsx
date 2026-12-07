import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';
import {
  ASSISTANT_MANAGE_PERMISSION,
  ASSISTANT_VIEW_PERMISSION,
} from '../../../../src/settings/assistant-types.ts';
import { SellerAssistantSettingsPanel } from '../../../../src/settings/seller-assistant-settings-panel.tsx';
import {
  SELLER_ASSISTANT_SETTINGS_PATH,
  type SellerAssistantSettingsAnswer,
} from '../../../../src/settings/seller-assistant-types.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('settings.seller-assistant.title') };
}

/** Settings › AI › Seller assistant (seller assistant phase 0, PR 3). */
export default async function SellerAssistantSettingsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('settings.seller-assistant.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="seller-assistant" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(ASSISTANT_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        pageTitle={title}
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('settings.assistant.permission-view'),
        })}
        backHref="/settings"
        backLabel={t('settings.sub.back')}
      />,
    );
  }
  const read = await serverGet<SellerAssistantSettingsAnswer>(SELLER_ASSISTANT_SETTINGS_PATH);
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
    <SellerAssistantSettingsPanel
      initial={read.body}
      canManage={permissionKeys.includes(ASSISTANT_MANAGE_PERMISSION)}
      csrfToken={csrfToken}
    />,
  );
}
