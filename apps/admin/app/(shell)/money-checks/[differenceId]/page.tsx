import { BackLink, LoadError, PageHeader } from '@mondapac/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { DifferenceDetailView } from '../../../../src/money-checks/difference-detail.tsx';
import {
  PAYOUT_VIEW_PERMISSION,
  VIEW_PERMISSION,
  type DifferenceDetail,
} from '../../../../src/money-checks/types.ts';
import { ORDER_VIEW_PERMISSION } from '../../../../src/sales/order-name.tsx';
import { SELLER_VIEW_PERMISSION } from '../../../../src/offer-review/standing.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { localZone } from '../../../../src/shared/format.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('money-checks.detail.page-title') };
}

export default async function DifferencePage({
  params,
}: {
  readonly params: Promise<{ readonly differenceId: string }>;
}) {
  const { differenceId } = await params;
  if (!UUID.test(differenceId)) notFound();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    // No session, so no shell; the page still has its heading.
    return (
      <div className="flex flex-col gap-4 p-4">
        <PageHeader title={t('money-checks.detail.page-title')} />
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      </div>
    );
  }
  const { session } = gate;
  const title = t('money-checks.title');
  const shell = (body: React.ReactNode) => (
    <AdminShell session={session} activeId="money-checks" title={title}>
      {body}
    </AdminShell>
  );
  const message = (key: 'no-access' | 'not-found') =>
    shell(
      <div className="flex flex-col gap-4">
        <BackLink href="/money-checks" label={title} />
        <PageHeader title={t(`money-checks.${key}-title`)} />
        <p className="text-fg-muted">{t(`money-checks.${key}`)}</p>
      </div>,
    );
  if (!session.permissionKeys.includes(VIEW_PERMISSION)) return message('no-access');
  const result = await serverGet<DifferenceDetail>(
    `commission-payouts/admin/money-checks/differences/${differenceId}`,
  );
  if (result.kind === 'signed-out') redirect('/session-ended');
  if (result.kind === 'forbidden') return message('no-access');
  if (result.kind === 'not-found') return message('not-found');
  if (result.kind !== 'ok') {
    return shell(
      <div className="flex flex-col gap-4">
        <BackLink href="/money-checks" label={title} />
        <PageHeader title={t('money-checks.detail.page-title')} />
        <LoadError message={t('money-checks.error.unavailable')} retryLabel={t('load.retry')} />
      </div>,
    );
  }
  return shell(
    <DifferenceDetailView
      initial={result.body}
      zone={localZone(session.timezone, session.marketTimezone)}
      canOpenPayouts={session.permissionKeys.includes(PAYOUT_VIEW_PERMISSION)}
      canOpenOrders={session.permissionKeys.includes(ORDER_VIEW_PERMISSION)}
      canOpenSellers={session.permissionKeys.includes(SELLER_VIEW_PERMISSION)}
      accountId={session.accountId}
      csrfToken={session.csrfToken}
    />,
  );
}
