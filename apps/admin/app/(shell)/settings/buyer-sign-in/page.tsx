import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { BuyerSignInPanel } from '../../../../src/buyer-sign-in/buyer-sign-in-panel.tsx';
import {
  SIGN_IN_METHODS_MANAGE_PERMISSION,
  SIGN_IN_METHODS_PATH,
  SIGN_IN_METHODS_VIEW_PERMISSION,
  signInMethodsOf,
} from '../../../../src/buyer-sign-in/types.ts';
import { CONNECTIONS_VIEW_PERMISSION } from '../../../../src/connections/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('buyer-sign-in.title') };
}

/** Settings › Buyer accounts › Buyer sign-in: which sign-in providers the buyer site offers. */
export default async function BuyerSignInPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('buyer-sign-in.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="buyer-sign-in" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(SIGN_IN_METHODS_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('buyer-sign-in.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const read = await serverGet<unknown>(SIGN_IN_METHODS_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  const answer = read.kind === 'ok' ? signInMethodsOf(read.body) : null;
  if (answer === null) {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('buyer-sign-in.load-failed')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <BuyerSignInPanel
      initial={answer}
      canManage={permissionKeys.includes(SIGN_IN_METHODS_MANAGE_PERMISSION)}
      canSeeConnections={permissionKeys.includes(CONNECTIONS_VIEW_PERMISSION)}
      csrfToken={csrfToken}
    />,
  );
}
