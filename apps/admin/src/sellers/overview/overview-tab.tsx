import { EmptyState } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { VIEW_PERMISSION as CUSTOMERS_VIEW_PERMISSION } from '../../customers/types.ts';
import { VIEW_PERMISSION as CERTIFICATES_VIEW_PERMISSION } from '../../certificates/types.ts';
import { VIEW_PERMISSION as DISPUTES_VIEW_PERMISSION } from '../../disputes/types.ts';
import { VIEW_PERMISSION as ORDERS_VIEW_PERMISSION } from '../../orders/types.ts';
import { VIEW_PERMISSION as PAYMENTS_VIEW_PERMISSION } from '../../payments/types.ts';
import { VIEW_PERMISSION as REVIEWS_VIEW_PERMISSION } from '../../reviews/types.ts';
import { SELLER_VIEW_PERMISSION, type HealthBand } from '../health-types.ts';
import type { SellerProgress } from '../progress-types.ts';
import { attentionOf } from './overview-model.ts';
import {
  AttentionPanel,
  GoToList,
  HealthPanel,
  IdentityCard,
  MoneyTiles,
  RatingCard,
  type GoToLink,
} from './overview-panels.tsx';
import type { OverviewData } from './overview-types.ts';

/** The lists that take `?sellerId=`, each offered only to a role that may open it. */
export function goToLinksOf(
  sellerId: string,
  keys: readonly string[],
  ordersTotal: number | null,
): readonly GoToLink[] {
  const q = `?sellerId=${sellerId}`;
  const all: readonly (GoToLink & { readonly key: string })[] = [
    { id: 'orders', key: ORDERS_VIEW_PERMISSION, href: `/orders${q}`, count: ordersTotal },
    {
      id: 'certificates',
      key: CERTIFICATES_VIEW_PERMISSION,
      href: `/certificates${q}`,
      count: null,
    },
    {
      id: 'customers',
      key: CUSTOMERS_VIEW_PERMISSION,
      href: `/sellers/${sellerId}/customers`,
      count: null,
    },
    { id: 'reviews', key: REVIEWS_VIEW_PERMISSION, href: `/reviews/moderation${q}`, count: null },
    { id: 'refunds', key: ORDERS_VIEW_PERMISSION, href: `/refunds${q}`, count: null },
    {
      id: 'disputes',
      key: DISPUTES_VIEW_PERMISSION,
      // Every case of the seller: without a view the list opens on Needs response.
      href: `/disputes${q}&view=all`,
      count: null,
    },
    { id: 'invoices', key: ORDERS_VIEW_PERMISSION, href: `/invoices${q}`, count: null },
    { id: 'shipments', key: ORDERS_VIEW_PERMISSION, href: `/shipments${q}`, count: null },
    { id: 'delivery-costs', key: ORDERS_VIEW_PERMISSION, href: `/delivery-costs${q}`, count: null },
    {
      id: 'payout-account',
      key: PAYMENTS_VIEW_PERMISSION,
      href: `/payout-accounts/${sellerId}`,
      count: null,
    },
  ];
  return all
    .filter((link) => keys.includes(link.key))
    .map(({ id, href, count }) => ({ id, href, count }));
}

/**
 * The Overview tab (seller page v2, phase 3, design O1 "Profile and health"): the main column holds
 * Needs attention, Seller health and four money tiles; the side column holds the identity card, the
 * rating and the links to the lists. On a phone the identity comes first. Each panel hides when the
 * role may not read it and says "Not available" when its read failed; the others stay.
 */
export function OverviewTab({
  sellerId,
  access,
  progress,
  data,
  keys,
  storeUrl,
}: {
  readonly sellerId: string;
  readonly access: string;
  readonly progress: SellerProgress | null;
  readonly data: OverviewData;
  readonly keys: readonly string[];
  readonly storeUrl: string | null;
}) {
  const t = useTranslations('sellers.tabs.empty');
  const band: HealthBand | null =
    data.health?.current?.kind === 'scored' ? data.health.current.band : null;
  const attention = attentionOf({
    sellerId,
    access,
    revisionWaiting: progress?.submitted ?? false,
    activeHolds: data.activeHolds,
    healthBand: band,
  });
  const links = goToLinksOf(sellerId, keys, data.ordersTotal);
  const nothing =
    progress === null && data.health === null && data.money === null && links.length === 0;
  if (nothing) return <EmptyState icon="store" title={t('title')} body={t('body')} />;
  return (
    // On a phone both columns dissolve into one list: attention first, then who the seller is,
    // then health and money, then rating and links. From `lg` they are the two columns.
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_290px]">
      <div className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-6">
        <div className="order-1">
          <AttentionPanel
            items={attention}
            complete={data.health !== null && data.activeHolds !== null && progress !== null}
          />
        </div>
        {keys.includes(SELLER_VIEW_PERMISSION) ? (
          <div className="order-3">
            <HealthPanel health={data.health} />
          </div>
        ) : null}
        <div className="order-4 empty:hidden">
          <MoneyTiles data={data} sellerId={sellerId} />
        </div>
      </div>
      <div className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-6">
        <div className="order-2">
          <IdentityCard progress={progress} data={data} storeUrl={storeUrl} />
        </div>
        <div className="order-5 empty:hidden">
          <RatingCard data={data} />
        </div>
        <div className="order-6 empty:hidden">
          <GoToList links={links} />
        </div>
      </div>
    </div>
  );
}
