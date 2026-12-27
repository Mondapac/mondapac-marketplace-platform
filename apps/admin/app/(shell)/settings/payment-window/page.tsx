import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { PaymentWindowPanel } from '../../../../src/payment-window/window-panel.tsx';
import {
  PAYMENT_WINDOW_MANAGE_PERMISSION,
  PAYMENT_WINDOW_PATH,
  PAYMENT_WINDOW_VIEW_PERMISSION,
  type PaymentWindow,
} from '../../../../src/payment-window/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('payment-window.title') };
}

export default async function PaymentWindowSettingsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('payment-window.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="payment-window" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(PAYMENT_WINDOW_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('payment-window.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const read = await serverGet<PaymentWindow>(PAYMENT_WINDOW_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind !== 'ok') {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('payment-window.unavailable')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <PaymentWindowPanel
      initial={read.body}
      canManage={permissionKeys.includes(PAYMENT_WINDOW_MANAGE_PERMISSION)}
      csrfToken={csrfToken}
    />,
  );
}
