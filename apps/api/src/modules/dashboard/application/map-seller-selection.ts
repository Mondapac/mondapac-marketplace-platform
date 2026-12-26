import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { PeriodRequest } from '../../reporting';
import { mapStatusOf, type MapStatus, type SellerSuperListFailure } from '../../sellers';
import type { NotSellingReason } from '../domain/seller-map-reasons';
import { isInScope, isSelected, type MapSelection } from '../domain/seller-map-places';
import {
  openMap,
  readOrders,
  sellersRefusal,
  sellingOf,
  type SellerMapDependencies,
  type SellerMapFailure,
  type SellingState,
} from './seller-map-flow';
import { readReasons } from './seller-map-reasons';
import { paidOrdersOf } from './use-cases/view-seller-map-totals.use-case';

/** What the seller map can narrow the Sellers list by; every part null: every seller on the map. */
export interface MapSellerFilter {
  readonly status: MapStatus | null;
  /** Why they are not selling: only beside the status `not-selling`. */
  readonly reason: NotSellingReason | null;
  readonly region: string | null;
  /** The service area of the seller's postcode, as the map counts, not the one of its file. */
  readonly area: string | null;
  readonly selection: MapSelection | null;
  /** Capital letters and digits, no space. */
  readonly postcode: string | null;
}

export interface MapSellersInput {
  readonly filter: MapSellerFilter;
  /** The days Selling and Not selling look at. */
  readonly period: PeriodRequest;
  /** The other fields of the Sellers list, or of its export: `sellers` checks them. */
  readonly list: Readonly<Record<string, unknown>>;
}

export type MapSellersFailure = SellerMapFailure | SellerSuperListFailure;

interface Selected {
  readonly sellerIds: readonly Id<'Seller'>[];
  readonly selling: SellingState | null;
}

const asksWhoSells = (status: MapStatus | null): boolean =>
  status === 'selling' || status === 'not-selling';

/**
 * The sellers behind a figure of the map, by the same places and the same status rule as its totals, so
 * that "Open these 8" lists eight. A key the filter needs and the viewer lacks refuses the whole
 * request; nothing is guessed when the orders cannot be read.
 */
export async function selectMapSellers(
  deps: SellerMapDependencies,
  context: CallContext,
  { filter, period }: MapSellersInput,
): Promise<Result<Selected, SellerMapFailure>> {
  const opened = await openMap(deps, context, period);
  if (!opened.ok) return opened;
  const { viewer, map } = opened.value;
  const { status, reason, selection, postcode } = filter;
  const needsOrders = asksWhoSells(status);
  // "On sale, no order yet" says as much about the seller's products as "No product on sale".
  const needsProducts = reason === 'no-product' || reason === 'no-order';
  if (
    (needsOrders && !viewer.orders) ||
    (needsProducts && !viewer.products) ||
    (postcode !== null && !viewer.postcodes)
  ) {
    return err({ code: 'access.denied' });
  }
  const [read, part] = await Promise.all([
    deps.sellers.sellerMapSellers(context, { activityId: null }),
    needsOrders ? readOrders(deps, context, viewer, period) : null,
  ]);
  if (!read.ok) return err(sellersRefusal(read.error));
  const { state, orders } = sellingOf(part);
  if (needsOrders && state === 'error') return err({ code: 'access.unavailable' });
  const kept = read.value.sellers.filter((seller) => {
    const place = map.geography.placeOf(seller.postcode);
    return (
      isInScope(place, filter) &&
      isSelected(place, selection) &&
      (postcode === null || seller.postcode === postcode) &&
      (status === null ||
        status ===
          mapStatusOf(seller.standing, needsOrders ? paidOrdersOf(orders, seller.sellerId) : null))
    );
  });
  const selling = needsOrders ? state : null;
  if (reason === null) return ok({ sellerIds: kept.map(({ sellerId }) => sellerId), selling });
  const reasons = await readReasons(deps, context, viewer, kept);
  if (reasons.status === 'error') return err({ code: 'access.unavailable' });
  const { why } = reasons.value;
  const sellerIds = kept.flatMap(({ sellerId }) =>
    why.get(sellerId)?.reason === reason ? [sellerId] : [],
  );
  return ok({ sellerIds, selling });
}
