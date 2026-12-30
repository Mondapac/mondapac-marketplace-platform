import { LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../src/server/bff.ts';
import { panelConfig } from '../../../src/server/config.ts';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';
import { localZone } from '../../../src/shared/format.ts';
import { SellersQueuesMenu } from '../../../src/sellers/sellers-queues-menu.tsx';
import { SellersList } from '../../../src/sellers/sellers-list.tsx';
import { SETTLEMENT_VIEW_PERMISSION } from '../../../src/commission/types.ts';
import { ORPHANED_VIEW_PERMISSION } from '../../../src/sellers/orphaned-types.ts';
import { SELLER_VIEW_PERMISSION } from '../../../src/sellers/health-types.ts';
import { mapFiltersFromAddress } from '../../../src/sellers/seller-map-filters.ts';
import { TAX_VIEW_PERMISSION } from '../../../src/sellers/tax-registration-types.ts';
import { LIST_PERMISSION, TAX_CHECK_FILTERS } from '../../../src/sellers/types.ts';

/** An activity id or `none`, as the Sellers list filter takes it. */
const ACTIVITY_PARAM = /^(?:none|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** The Inbox item Seller requests opens this page on the review tab (menu design v2). */
const REQUESTS_TAB = 'awaiting-review';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('sellers.list.title') };
}

export default async function SellersPage({
  searchParams,
}: {
  readonly searchParams: Promise<Readonly<Record<string, string | readonly string[] | undefined>>>;
}) {
  const params = await searchParams;
  const { tab, activity, ownRate, taxCheck } = params;
  // The Business activities list links here with the activity's id (or `none`).
  const activityId =
    typeof activity === 'string' && ACTIVITY_PARAM.test(activity) ? activity : undefined;
  const requests = tab === REQUESTS_TAB;
  const gate = await requireSession();
  const canSeeTaxChecks =
    gate.kind !== 'unavailable' && gate.session.permissionKeys.includes(TAX_VIEW_PERMISSION);
  // Inbox › GST checks opens the open tax checks.
  const openChecks =
    canSeeTaxChecks && !requests
      ? TAX_CHECK_FILTERS.find((value) => value === taxCheck)
      : undefined;
  // The seller map links here with its own filters.
  const filters = requests
    ? {}
    : {
        ...mapFiltersFromAddress(params),
        ...(activityId === undefined ? {} : { activityId }),
        // Commission and payouts links here with the sellers that have a rate of their own.
        ...(ownRate === 'true' ? { ownRate } : {}),
        ...(openChecks === undefined ? {} : { taxCheck: openChecks }),
      };
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('sellers.list.title');
  const allowed = gate.session.permissionKeys.includes(LIST_PERMISSION);
  // List paging (settings): page numbers only when the Market says so; a value that cannot be
  // read means Previous and next.
  let paging: 'pages' | 'prev-next' = 'prev-next';
  let marketId = '';
  if (allowed) {
    const mode = await serverGet<{ readonly listPaging: string }>('settings/admin/list-paging');
    paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
    marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  }
  return (
    <AdminShell
      session={gate.session}
      activeId={requests ? 'seller-requests' : openChecks === undefined ? 'sellers' : 'tax-checks'}
      title={title}
    >
      <PageHeader
        title={title}
        className="mb-4"
        actions={
          allowed ? (
            <SellersQueuesMenu
              current="all"
              canHealth={gate.session.permissionKeys.includes(SELLER_VIEW_PERMISSION)}
              canOrphaned={gate.session.permissionKeys.includes(ORPHANED_VIEW_PERMISSION)}
            />
          ) : undefined
        }
      />
      {allowed ? (
        <SellersList
          key={requests ? 'requests' : `all-${JSON.stringify(filters)}`}
          initialTab={requests ? REQUESTS_TAB : 'all'}
          {...(Object.keys(filters).length === 0 ? {} : { initialFilters: filters })}
          canUseMap={gate.session.permissionKeys.includes(ORPHANED_VIEW_PERMISSION)}
          canSeeRates={gate.session.permissionKeys.includes(SETTLEMENT_VIEW_PERMISSION)}
          canSeeTaxChecks={canSeeTaxChecks}
          csrfToken={gate.session.csrfToken}
          zone={localZone(gate.session.timezone, gate.session.marketTimezone)}
          paging={paging}
          accountId={gate.session.accountId}
          marketId={marketId}
        />
      ) : (
        <>
          <p className="text-fg-muted">{t('sellers.list.no-access')}</p>
          <p className="mt-4">
            <a className="font-medium text-link underline" href="/">
              {t('sellers.list.back-home')}
            </a>
          </p>
        </>
      )}
    </AdminShell>
  );
}
