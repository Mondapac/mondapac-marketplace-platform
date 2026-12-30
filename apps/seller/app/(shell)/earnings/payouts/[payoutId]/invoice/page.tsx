import { BackLink, EmptyState, LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { CommissionInvoiceView } from '../../../../../../src/earnings/payout/commission-invoice.tsx';
import { isUuid } from '../../../../../../src/server/catalog-page.ts';
import { loadCommissionInvoicePage } from '../../../../../../src/server/payout-detail-page.ts';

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
  if (!isUuid(payoutId)) notFound();
  const t = await getTranslations();
  const page = await loadCommissionInvoicePage(payoutId);
  if (page.kind === 'ok') return <CommissionInvoiceView invoice={page.invoice} />;
  if (page.kind === 'unavailable') {
    return (
      <div className="flex flex-col gap-4 p-6">
        <BackLink href={`/earnings/payouts/${payoutId}`} label={t('payouts.invoice.back')} />
        <PageHeader title={t('payouts.invoice.title')} />
        <LoadError message={t('payouts.invoice.unavailable')} retryLabel={t('load.retry')} />
      </div>
    );
  }
  const denied = page.kind === 'no-access';
  return (
    <div className="p-6">
      <EmptyState
        size="page"
        icon={denied ? 'lock' : 'receipt'}
        title={t(denied ? 'earnings.no-access.title' : 'payouts.invoice.none-title')}
        body={t(denied ? 'earnings.no-access.body' : 'payouts.invoice.none')}
        action={
          <BackLink
            href={denied ? '/' : `/earnings/payouts/${payoutId}`}
            label={t(denied ? 'settings.back-home' : 'payouts.invoice.back')}
          />
        }
      />
    </div>
  );
}
