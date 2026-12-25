import { LoadError, PageHeader } from '@mondapac/ui';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { SellerReferralView } from '../../../src/seller-referral/seller-referral-view.tsx';
import {
  SELLER_REFERRAL_MANAGE,
  SELLER_REFERRAL_TABS,
  SELLER_REFERRAL_VIEW,
  TERMS_PATH,
  type SellerProgram,
} from '../../../src/seller-referral/types.ts';
import { SELLER_VIEW_PERMISSION } from '../../../src/sellers/health-types.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../src/server/bff.ts';
import { panelConfig } from '../../../src/server/config.ts';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';
import { localZone } from '../../../src/shared/format.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata() {
  const t = await getTranslations('seller-referral');
  return { title: t('title') };
}

/** Marketing › Seller referral; `?tab=` opens a list, `?shop=` is one shop's referrals. */
export default async function SellerReferralPage({
  searchParams,
}: {
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken, accountId, timezone, marketTimezone } = gate.session;
  const keys = new Set(permissionKeys);
  const title = t('seller-referral.title');
  const shell = (content: React.ReactNode) => (
    <AdminShell session={gate.session} activeId="seller-referral" title={title}>
      {content}
    </AdminShell>
  );
  const notice = (content: React.ReactNode) =>
    shell(
      <>
        <PageHeader title={title} className="mb-4" />
        {content}
      </>,
    );
  const denied = <p className="text-fg-muted">{t('seller-referral.no-access')}</p>;
  if (!keys.has(SELLER_REFERRAL_VIEW)) return notice(denied);
  const [mode, program] = await Promise.all([
    serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
    serverGet<SellerProgram>(TERMS_PATH),
  ]);
  if (program.kind === 'signed-out') redirect('/session-ended');
  if (program.kind === 'forbidden') return notice(denied);
  if (program.kind !== 'ok') {
    return notice(
      <LoadError message={t('seller-referral.unavailable')} retryLabel={t('load.retry')} />,
    );
  }
  const { shop, tab } = await searchParams;
  return shell(
    <SellerReferralView
      initialTab={SELLER_REFERRAL_TABS.find((one) => one === tab) ?? 'rewards'}
      program={program.body}
      manager={keys.has(SELLER_REFERRAL_MANAGE)}
      canOpenSellers={keys.has(SELLER_VIEW_PERMISSION)}
      shop={typeof shop === 'string' && UUID.test(shop) ? shop : null}
      csrfToken={csrfToken}
      paging={mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next'}
      accountId={accountId}
      marketId={panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? ''}
      zone={localZone(timezone, marketTimezone)}
    />,
  );
}
