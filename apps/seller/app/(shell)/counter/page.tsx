import { LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { CounterScreen } from '../../../src/counter/counter-screen.tsx';
import { ORDER_READY_PERMISSION, ORDER_UNAVAILABLE_PERMISSION } from '../../../src/orders/types.ts';
import { loadCounterPage } from '../../../src/server/counter-page.ts';
import { SellerShell } from '../../../src/server/seller-shell.tsx';
import { storeStatusShown } from '../../../src/server/store-hours-switch.ts';
import { StepUpProvider } from '../../../src/step-up/step-up.tsx';
import { STORE_STATUS_MANAGE_PERMISSION } from '../../../src/store-hours/closing/types.ts';
import { StoreStatus } from '../../../src/store-status/store-status.tsx';
import { SupportNotice } from '../../../src/support/support-notice.tsx';
import { TEAM_INVITE_PERMISSION } from '../../../src/team/types.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('counter.title') };
}

/** The Counter screen: the whole window, without the panel's menu and top bar. */
export default async function CounterPage() {
  const t = await getTranslations();
  const page = await loadCounterPage();
  if (page.kind === 'unavailable') {
    return (
      <div className="p-6">
        <PageHeader title={t('counter.title')} className="mb-4" />
        <LoadError
          message={t('orders.error.unavailable')}
          retryLabel={t('load.retry')}
          className="w-full"
        />
      </div>
    );
  }
  const { session } = page;
  if (page.kind !== 'ok') {
    return (
      <SellerShell session={session} activeId="s_orders" title={t('counter.title')}>
        <PageHeader title={t(`counter.${page.kind}.title`)} className="mb-2" />
        <p className="text-fg-muted">{t(`counter.${page.kind}.body`)}</p>
      </SellerShell>
    );
  }
  const may = (key: string) => session.permissionKeys.includes(key);
  return (
    <StepUpProvider>
      <SupportNotice />
      <CounterScreen
        csrfToken={session.csrfToken}
        canAccept={may(ORDER_READY_PERMISSION)}
        canReject={may(ORDER_UNAVAILABLE_PERMISSION)}
        teamHref={may(TEAM_INVITE_PERMISSION) ? '/settings/team' : null}
        status={
          (await storeStatusShown(session)) ? (
            <StoreStatus
              background={session.actingAs != null}
              sellerId={session.sellerId}
              csrfToken={session.csrfToken}
              canManage={may(STORE_STATUS_MANAGE_PERMISSION)}
            />
          ) : null
        }
      />
    </StepUpProvider>
  );
}
