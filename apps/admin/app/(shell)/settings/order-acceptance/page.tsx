import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { OrderAcceptancePanel } from '../../../../src/order-acceptance/order-acceptance-panel.tsx';
import {
  ORDER_ACCEPTANCE_MANAGE_PERMISSION,
  ORDER_ACCEPTANCE_PATH,
  ORDER_ACCEPTANCE_VIEW_PERMISSION,
  orderAcceptanceAnswerOf,
} from '../../../../src/order-acceptance/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('order-acceptance-settings.title') };
}

/** Settings › Orders › Order acceptance: manual or automatic acceptance and its times. */
export default async function OrderAcceptanceSettingsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('order-acceptance-settings.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="order-acceptance" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(ORDER_ACCEPTANCE_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('order-acceptance-settings.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const read = await serverGet<unknown>(ORDER_ACCEPTANCE_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  const answer = read.kind === 'ok' ? orderAcceptanceAnswerOf(read.body) : null;
  if (answer === null) {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('order-acceptance-settings.load-failed')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <OrderAcceptancePanel
      initial={answer}
      canManage={permissionKeys.includes(ORDER_ACCEPTANCE_MANAGE_PERMISSION)}
      csrfToken={csrfToken}
    />,
  );
}
