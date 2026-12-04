import { LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { PICKUP_REISSUE_PERMISSION } from '../../../src/orders/types.ts';
import { toId } from '../../../src/sales/search-route.ts';
import { ShipmentsList } from '../../../src/sales/shipments/shipments-list.tsx';
import { PICKUP_TABS, VIEW_PERMISSION } from '../../../src/sales/shipments/shipments-types.ts';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../src/server/bff.ts';
import { panelConfig } from '../../../src/server/config.ts';
import { requireSession } from '../../../src/server/session.ts';
import { localZone } from '../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('pickups.page-title') };
}

/**
 * The Pickups list (Fulfilment > Pickups): the paid parts the buyer collects in person, by where
 * the handover stands. It is the Shipments list's machinery over the API's `pickup` tabs.
 */
export default async function PickupsPage({
  searchParams,
}: {
  readonly searchParams: Promise<{
    readonly sellerId?: string | readonly string[];
    readonly tab?: string | readonly string[];
  }>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('pickups.title');
  // List paging (settings): page numbers only when the Market says so; a value that cannot be
  // read means Previous and next, which works for any number of pickups.
  const mode = await serverGet<{ readonly listPaging: string }>('settings/admin/list-paging');
  const paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  // A link may name one seller and one tab; anything unknown is ignored (UUID v7, a pickup tab).
  const { sellerId, tab } = await searchParams;
  const seller = typeof sellerId === 'string' ? toId(sellerId) : null;
  const opening = PICKUP_TABS.find((value) => value === tab || `pickup-${String(tab)}` === value);
  return (
    <AdminShell session={gate.session} activeId="pickups" title={title}>
      <PageHeader title={title} className="mb-4" />
      {gate.session.permissionKeys.includes(VIEW_PERMISSION) ? (
        <ShipmentsList
          scope="pickups"
          paging={paging}
          accountId={gate.session.accountId}
          marketId={marketId}
          csrfToken={gate.session.csrfToken}
          canReissuePickupCode={gate.session.permissionKeys.includes(PICKUP_REISSUE_PERMISSION)}
          zone={localZone(gate.session.timezone, gate.session.marketTimezone)}
          sellerId={seller}
          tab={opening ?? null}
        />
      ) : (
        <>
          <p className="text-fg-muted">{t('pickups.no-access')}</p>
          <p className="mt-4">
            <a className="font-medium text-link underline" href="/">
              {t('shipments.back-home')}
            </a>
          </p>
        </>
      )}
    </AdminShell>
  );
}
