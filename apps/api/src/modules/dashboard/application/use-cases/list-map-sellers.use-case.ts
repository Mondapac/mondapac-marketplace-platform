import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import type { PeriodRequest } from '../../../reporting';
import {
  mapStatusOf,
  type MapStatus,
  type SellerSuperListFailure,
  type SellerSuperListPage,
} from '../../../sellers';
import type { NotSellingReason } from '../../domain/seller-map-reasons';
import { isInScope, isSelected, type MapSelection } from '../../domain/seller-map-places';
import {
  openMap,
  readOrders,
  SELLER_MAP_KEYS,
  sellersRefusal,
  sellingOf,
  type SellerMapDependencies,
  type SellerMapFailure,
  type SellingState,
} from '../seller-map-flow';
import { readReasons } from '../seller-map-reasons';
import { paidOrdersOf } from './view-seller-map-totals.use-case';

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

export interface MapSellersPage {
  readonly page: SellerSuperListPage;
  /** Null when the filter does not ask who sells. `before-first-order`: then nobody is listed. */
  readonly selling: SellingState | null;
}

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
async function selectSellers(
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

const RULE: AccessDeclaration['rule'] = { kind: 'permissions', allOf: SELLER_MAP_KEYS };

/**
 * `dashboard.list-map-sellers` (seller map PR 4, ADR-0074): the admin Sellers list, limited to the
 * sellers that the map's filters keep. Rule: the keys of the map; Selling and Not selling also need
 * `ordering.order.view`, a reason that speaks of products `catalog.product.view`, a postcode `sellers.business-details.view` (`sellers` then writes the audit
 * row, decision 7.3). The rows are those of the Sellers list and hold no postcode.
 */
export class ListMapSellers extends UseCase<MapSellersInput, MapSellersPage, MapSellersFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'dashboard.list-map-sellers',
    rule: RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerMapDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: MapSellersInput,
  ): Promise<Result<MapSellersPage, MapSellersFailure>> {
    const selected = await selectSellers(this.deps, context, input);
    if (!selected.ok) return selected;
    const { sellerIds, selling } = selected.value;
    const page = await this.deps.sellers.mapSellerList(context, {
      sellerIds,
      postcode: input.filter.postcode,
      list: input.list,
    });
    return page.ok ? ok({ page: page.value, selling }) : page;
  }
}

/** `dashboard.export-map-sellers` (seller map PR 4): the same sellers as the file of the Sellers list. */
export class ExportMapSellers extends UseCase<MapSellersInput, ExportFile, MapSellersFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'dashboard.export-map-sellers',
    rule: RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerMapDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: MapSellersInput,
  ): Promise<Result<ExportFile, MapSellersFailure>> {
    const selected = await selectSellers(this.deps, context, input);
    if (!selected.ok) return selected;
    return this.deps.sellers.mapSellerExport(context, {
      sellerIds: selected.value.sellerIds,
      postcode: input.filter.postcode,
      list: input.list,
    });
  }
}
