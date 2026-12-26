import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { PeriodRequest } from '../../reporting';
import { mapStatusOf, type MapStatus, type SellerSuperListFailure } from '../../sellers';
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
import { paidOrdersOf } from './use-cases/view-seller-map-totals.use-case';

/** What the seller map can narrow the Sellers list by; every part null: every seller on the map. */
export interface MapSellerFilter {
  readonly status: MapStatus | null;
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
  const { status, selection, postcode } = filter;
  const needsOrders = asksWhoSells(status);
  if ((needsOrders && !viewer.orders) || (postcode !== null && !viewer.postcodes)) {
    return err({ code: 'access.denied' });
  }
  const [read, part] = await Promise.all([
    deps.sellers.sellerMapSellers(context, { activityId: null }),
    needsOrders ? readOrders(deps, context, viewer, period) : null,
  ]);
  if (!read.ok) return err(sellersRefusal(read.error));
  const { state, orders } = sellingOf(part);
  if (needsOrders && state === 'error') return err({ code: 'access.unavailable' });
  const sellerIds = read.value.sellers.flatMap((seller) => {
    const place = map.geography.placeOf(seller.postcode);
    const kept =
      isInScope(place, filter) &&
      isSelected(place, selection) &&
      (postcode === null || seller.postcode === postcode) &&
      (status === null ||
        status ===
          mapStatusOf(seller.standing, needsOrders ? paidOrdersOf(orders, seller.sellerId) : null));
    return kept ? [seller.sellerId] : [];
  });
  return ok({ sellerIds, selling: needsOrders ? state : null });
}
