import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { OrderAlertsPanel } from '../../../../src/alerts-settings/order-alerts-panel.tsx';
import {
  PUSH_DELIVERY_PATH,
  pushDeliveryOf,
} from '../../../../src/alerts-settings/push-delivery-types.ts';
import {
  ORDER_ALERTS_MANAGE_PERMISSION,
  ORDER_ALERTS_PATH,
  ORDER_ALERTS_VIEW_PERMISSION,
  alertsAnswerOf,
} from '../../../../src/alerts-settings/types.ts';
import { ORDER_ACCEPTANCE_VIEW_PERMISSION } from '../../../../src/order-acceptance/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('order-alerts-settings.title') };
}

/** Settings › Orders › Order alerts: the sound of a new order in every shop. */
export default async function OrderAlertsSettingsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('order-alerts-settings.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="order-alerts" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(ORDER_ALERTS_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('order-alerts-settings.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const [read, delivery] = await Promise.all([
    serverGet<unknown>(ORDER_ALERTS_PATH),
    serverGet<unknown>(PUSH_DELIVERY_PATH),
  ]);
  if (read.kind === 'signed-out') redirect('/session-ended');
  const answer = read.kind === 'ok' ? alertsAnswerOf(read.body) : null;
  if (answer === null) {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('alerts-settings.load-failed')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <OrderAlertsPanel
      initial={answer}
      canManage={permissionKeys.includes(ORDER_ALERTS_MANAGE_PERMISSION)}
      csrfToken={csrfToken}
      acceptanceHref={
        permissionKeys.includes(ORDER_ACCEPTANCE_VIEW_PERMISSION)
          ? '/settings/order-acceptance#setting-order-acceptance-reminder-minutes'
          : null
      }
      delivery={delivery.kind === 'ok' ? pushDeliveryOf(delivery.body) : null}
    />,
  );
}
