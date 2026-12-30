import { BackLink, LoadError, PageHeader, type CommissionInvoice } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { SETTLEMENT_VIEW_PERMISSION } from '../../../../src/commission/types.ts';
import { PayoutDetailView } from '../../../../src/payouts/payout-detail.tsx';
import {
  APPROVE_PERMISSION,
  VIEW_PERMISSION,
  type PayoutDetail,
} from '../../../../src/payouts/types.ts';
import { SELLER_VIEW_PERMISSION } from '../../../../src/offer-review/standing.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../../src/server/bff.ts';
import { panelConfig } from '../../../../src/server/config.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { localZone } from '../../../../src/shared/format.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('payouts.detail.page-title') };
}

export default async function PayoutPage({
  params,
}: {
  readonly params: Promise<{ readonly payoutId: string }>;
}) {
  const { payoutId } = await params;
  if (!UUID.test(payoutId)) notFound();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    // No session, so no shell; the page still has its heading.
    return (
      <div className="flex flex-col gap-4 p-4">
        <PageHeader title={t('payouts.detail.page-title')} />
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      </div>
    );
  }
  const { session } = gate;
  const title = t('payouts.title');
  const shell = (body: React.ReactNode) => (
    <AdminShell session={session} activeId="payouts" title={title}>
      {body}
    </AdminShell>
  );
  const message = (key: 'no-access' | 'not-found') =>
    shell(
      <div className="flex flex-col gap-4">
        <BackLink href="/payouts" label={title} />
        <PageHeader title={t(`payouts.${key}-title`)} />
        <p className="text-fg-muted">{t(`payouts.${key}`)}</p>
      </div>,
    );
  if (!session.permissionKeys.includes(VIEW_PERMISSION)) return message('no-access');
  const canSeeOrders = session.permissionKeys.includes(SETTLEMENT_VIEW_PERMISSION);
  const [result, setting, invoice] = await Promise.all([
    serverGet<PayoutDetail>(`commission-payouts/admin/payouts/${payoutId}`),
    serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
    canSeeOrders
      ? serverGet<CommissionInvoice>(`commission-payouts/admin/payouts/${payoutId}/invoice`)
      : null,
  ]);
  if (result.kind === 'signed-out') redirect('/session-ended');
  if (result.kind === 'forbidden') return message('no-access');
  if (result.kind === 'not-found') return message('not-found');
  if (result.kind !== 'ok') {
    return shell(
      <div className="flex flex-col gap-4">
        <BackLink href="/payouts" label={title} />
        <PageHeader title={t('payouts.detail.page-title')} />
        <LoadError message={t('payouts.error.unavailable')} retryLabel={t('load.retry')} />
      </div>,
    );
  }
  const paging =
    setting.kind === 'ok' && setting.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  return shell(
    <PayoutDetailView
      initial={result.body}
      zone={localZone(session.timezone, session.marketTimezone)}
      canApprove={session.permissionKeys.includes(APPROVE_PERMISSION)}
      canSeeOrders={canSeeOrders}
      // An extra: when it cannot be read the payout still shows.
      hasInvoice={invoice?.kind === 'ok'}
      canOpenSellers={session.permissionKeys.includes(SELLER_VIEW_PERMISSION)}
      accountId={session.accountId}
      marketId={marketId}
      paging={paging}
      csrfToken={session.csrfToken}
    />,
  );
}
