import { LoadError, PageHeader } from '@mondapac/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { SELLERS_VIEW } from '../../../../src/promotions-settings/types.ts';
import { VIEW_PERMISSION as CUSTOMERS_VIEW } from '../../../../src/customers/types.ts';
import { VIEW_PERMISSION } from '../../../../src/catalog/types.ts';
import { PromotionPage } from '../../../../src/promotions/promotion-page.tsx';
import {
  PROMOTIONS_MANAGE,
  promotionPath,
  type PromotionDetail,
} from '../../../../src/promotions/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { localZone } from '../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('promotions');
  return { title: t('list.title') };
}

/** One promotion, for a manager: the page shows money, which a viewer never sees. */
export default async function PromotionDetailPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly promotionId: string }>;
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { promotionId } = await params;
  const { tab } = await searchParams;
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken, timezone, marketTimezone } = gate.session;
  const title = t('promotions.list.title');
  const shell = (content: React.ReactNode) => (
    <AdminShell session={gate.session} activeId="promotions" title={title}>
      <PageHeader title={title} className="mb-4" />
      {content}
    </AdminShell>
  );
  const denied = <p className="text-fg-muted">{t('promotions.detail.no-access')}</p>;
  if (!permissionKeys.includes(PROMOTIONS_MANAGE)) return shell(denied);
  const read = await serverGet<PromotionDetail>(promotionPath(promotionId));
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind === 'forbidden') return shell(denied);
  // An unknown id, one of another Market and a Market with promotions off look the same.
  if (read.kind === 'not-found' || read.kind === 'invalid') notFound();
  if (read.kind !== 'ok') {
    return shell(<LoadError message={t('promotions.unavailable')} retryLabel={t('load.retry')} />);
  }
  return (
    <AdminShell session={gate.session} activeId="promotions" title={title}>
      <PromotionPage
        initial={read.body}
        initialTab={typeof tab === 'string' ? tab : undefined}
        gates={{
          sellers: permissionKeys.includes(SELLERS_VIEW),
          products: permissionKeys.includes(VIEW_PERMISSION),
          customers: permissionKeys.includes(CUSTOMERS_VIEW),
          orders: permissionKeys.includes('ordering.order.view'),
        }}
        csrfToken={csrfToken}
        zone={localZone(timezone, marketTimezone)}
      />
    </AdminShell>
  );
}
