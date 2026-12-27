import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { SellerSignUpPanel } from '../../../../src/seller-sign-up-setting/seller-sign-up-panel.tsx';
import {
  SELLER_SIGN_UP_MANAGE_PERMISSION,
  SELLER_SIGN_UP_PATH,
  SELLER_SIGN_UP_VIEW_PERMISSION,
  sellerSignUpAnswerOf,
} from '../../../../src/seller-sign-up-setting/types.ts';
import {
  CONNECTIONS_PATH,
  CONNECTIONS_VIEW_PERMISSION,
  connectionsOf,
} from '../../../../src/connections/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('seller-sign-up-setting.title') };
}

/** Settings › Sellers › Seller sign-up: whether people can create a seller account themselves. */
export default async function SellerSignUpSettingsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('seller-sign-up-setting.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="seller-sign-up" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(SELLER_SIGN_UP_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('seller-sign-up-setting.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const read = await serverGet<unknown>(SELLER_SIGN_UP_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  const answer = read.kind === 'ok' ? sellerSignUpAnswerOf(read.body) : null;
  if (answer === null) {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('seller-sign-up-setting.load-failed')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  // Only for an admin who may see it; a read that fails says nothing about the key.
  const connections = permissionKeys.includes(CONNECTIONS_VIEW_PERMISSION)
    ? await serverGet<unknown>(CONNECTIONS_PATH)
    : null;
  const lookup =
    connections?.kind === 'ok'
      ? connectionsOf(connections.body)?.find(({ service }) => service === 'abn-lookup')
      : undefined;
  return shell(
    <SellerSignUpPanel
      initial={answer}
      registerKeySet={lookup === undefined ? null : lookup.source !== 'none'}
      canManage={permissionKeys.includes(SELLER_SIGN_UP_MANAGE_PERMISSION)}
      csrfToken={csrfToken}
    />,
  );
}
