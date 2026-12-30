import { BackLink, EmptyState, LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { PayoutDetailView } from '../../../../../src/earnings/payout/payout-detail.tsx';
import { panelHostFor } from '../../../../../src/server/bff.ts';
import { isUuid } from '../../../../../src/server/catalog-page.ts';
import { panelConfig } from '../../../../../src/server/config.ts';
import { loadPayoutDetailPage } from '../../../../../src/server/payout-detail-page.ts';
import { SellerShell } from '../../../../../src/server/seller-shell.tsx';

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
  if (!isUuid(payoutId)) notFound();
  const t = await getTranslations();
  const title = t('payouts.detail.page-title');
  const failed = (
    <LoadError message={t('payouts.detail.unavailable')} retryLabel={t('load.retry')} />
  );
  const page = await loadPayoutDetailPage(payoutId);
  if (page.kind === 'no-session') {
    return (
      <div className="flex flex-col gap-4 p-6">
        <PageHeader title={title} />
        {failed}
      </div>
    );
  }
  const shell = (body: React.ReactNode) => (
    <SellerShell session={page.session} activeId="s_earnings" title={t('earnings.title')}>
      {body}
    </SellerShell>
  );
  if (page.kind === 'no-access') {
    return shell(
      <>
        <PageHeader title={t('earnings.no-access.title')} className="mb-2" />
        <p className="text-fg-muted">{t('earnings.no-access.body')}</p>
      </>,
    );
  }
  if (page.kind === 'not-found') {
    return shell(
      <EmptyState
        size="page"
        icon="receipt"
        title={t('payouts.detail.not-found-title')}
        body={t('payouts.detail.not-found')}
        action={<BackLink href="/earnings" label={t('payouts.detail.back')} />}
      />,
    );
  }
  if (page.kind === 'unavailable') {
    return shell(
      <div className="flex flex-col gap-4">
        <BackLink href="/earnings" label={t('payouts.detail.back')} />
        <PageHeader title={title} />
        {failed}
      </div>,
    );
  }
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  return shell(
    <PayoutDetailView
      payout={page.payout}
      paging={page.paging}
      hasInvoice={page.hasInvoice}
      accountId={page.session.accountId}
      marketId={marketId}
      csrfToken={page.session.csrfToken}
    />,
  );
}
