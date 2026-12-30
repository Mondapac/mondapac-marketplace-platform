import { BackLink, LoadError, PageHeader } from '@mondapac/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import type { DisputeCaseWork } from '../../../../src/disputes/case-types.ts';
import { DisputeDetailView } from '../../../../src/disputes/dispute-detail.tsx';
import {
  ATTRIBUTE_PERMISSION,
  VIEW_PERMISSION,
  type DisputeDetail,
} from '../../../../src/disputes/types.ts';
import { ORDER_VIEW_PERMISSION } from '../../../../src/sales/order-name.tsx';
import { SELLER_VIEW_PERMISSION } from '../../../../src/offer-review/standing.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { localZone } from '../../../../src/shared/format.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('disputes.detail.page-title') };
}

export default async function DisputePage({
  params,
}: {
  readonly params: Promise<{ readonly disputeId: string }>;
}) {
  const { disputeId } = await params;
  if (!UUID.test(disputeId)) notFound();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    // No session, so no shell; the page still has its heading.
    return (
      <div className="flex flex-col gap-4 p-4">
        <PageHeader title={t('disputes.detail.page-title')} />
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      </div>
    );
  }
  const { session } = gate;
  const title = t('disputes.title');
  const shell = (body: React.ReactNode) => (
    <AdminShell session={session} activeId="disputes" title={title}>
      {body}
    </AdminShell>
  );
  const message = (key: 'no-access' | 'not-found') =>
    shell(
      <div className="flex flex-col gap-4">
        <BackLink href="/disputes" label={title} />
        <PageHeader title={t(`disputes.${key}-title`)} />
        <p className="text-fg-muted">{t(`disputes.${key}`)}</p>
      </div>,
    );
  if (!session.permissionKeys.includes(VIEW_PERMISSION)) return message('no-access');
  const [result, work] = await Promise.all([
    serverGet<DisputeDetail>(`commission-payouts/admin/disputes/${disputeId}`),
    serverGet<DisputeCaseWork>(`commission-payouts/admin/disputes/${disputeId}/work`),
  ]);
  if (result.kind === 'signed-out') redirect('/session-ended');
  if (result.kind === 'forbidden') return message('no-access');
  if (result.kind === 'not-found') return message('not-found');
  if (result.kind !== 'ok') {
    return shell(
      <div className="flex flex-col gap-4">
        <BackLink href="/disputes" label={title} />
        <PageHeader title={t('disputes.detail.page-title')} />
        <LoadError message={t('disputes.error.unavailable')} retryLabel={t('load.retry')} />
      </div>,
    );
  }
  return shell(
    <DisputeDetailView
      initial={result.body}
      initialWork={work.kind === 'ok' ? work.body : null}
      zone={localZone(session.timezone, session.marketTimezone)}
      canDecide={session.permissionKeys.includes(ATTRIBUTE_PERMISSION)}
      canOpenOrders={session.permissionKeys.includes(ORDER_VIEW_PERMISSION)}
      canOpenSellers={session.permissionKeys.includes(SELLER_VIEW_PERMISSION)}
      accountId={session.accountId}
      csrfToken={session.csrfToken}
    />,
  );
}
