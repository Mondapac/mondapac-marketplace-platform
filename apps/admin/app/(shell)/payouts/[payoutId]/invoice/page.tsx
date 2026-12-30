import { BackLink, EmptyState, LoadError, PageHeader, type CommissionInvoice } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { notFound, redirect } from 'next/navigation';
import { SETTLEMENT_VIEW_PERMISSION } from '../../../../../src/commission/types.ts';
import { CommissionInvoiceView } from '../../../../../src/payouts/commission-invoice.tsx';
import { VIEW_PERMISSION } from '../../../../../src/payouts/types.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('payouts.invoice.title') };
}

/** The printable tax invoice for the commission of one payout. */
export default async function CommissionInvoicePage({
  params,
}: {
  readonly params: Promise<{ readonly payoutId: string }>;
}) {
  const { payoutId } = await params;
  if (!UUID.test(payoutId)) notFound();
  const gate = await requireSession();
  const t = await getTranslations();
  const failed = (
    <div className="flex flex-col gap-4 p-6">
      <BackLink href={`/payouts/${payoutId}`} label={t('payouts.invoice.back')} />
      <PageHeader title={t('payouts.invoice.title')} />
      <LoadError message={t('payouts.invoice.unavailable')} retryLabel={t('load.retry')} />
    </div>
  );
  const empty = (denied: boolean) => (
    <div className="p-6">
      <EmptyState
        size="page"
        icon={denied ? 'lock' : 'receipt'}
        title={t(denied ? 'payouts.no-access-title' : 'payouts.invoice.none-title')}
        body={t(denied ? 'payouts.no-access' : 'payouts.invoice.none')}
        action={
          <BackLink
            href={denied ? '/' : `/payouts/${payoutId}`}
            label={t(denied ? 'payouts.back-home' : 'payouts.invoice.back')}
          />
        }
      />
    </div>
  );
  if (gate.kind === 'unavailable') return failed;
  const { permissionKeys } = gate.session;
  if (
    !permissionKeys.includes(VIEW_PERMISSION) ||
    !permissionKeys.includes(SETTLEMENT_VIEW_PERMISSION)
  ) {
    return empty(true);
  }
  const read = await serverGet<CommissionInvoice>(
    `commission-payouts/admin/payouts/${payoutId}/invoice`,
  );
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind === 'forbidden') return empty(true);
  if (read.kind === 'not-found') return empty(false);
  return read.kind === 'ok' ? <CommissionInvoiceView invoice={read.body} /> : failed;
}
