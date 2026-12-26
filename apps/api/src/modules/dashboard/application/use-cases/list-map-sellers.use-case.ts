import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SellerSuperListPage } from '../../../sellers';
import {
  selectMapSellers,
  type MapSellerFilter,
  type MapSellersFailure,
  type MapSellersInput,
} from '../map-seller-selection';
import { SELLER_MAP_KEYS, type SellerMapDependencies, type SellingState } from '../seller-map-flow';

export type { MapSellerFilter, MapSellersFailure, MapSellersInput };

export interface MapSellersPage {
  readonly page: SellerSuperListPage;
  /** Null when the filter does not ask who sells. `before-first-order`: then nobody is listed. */
  readonly selling: SellingState | null;
}

/**
 * `dashboard.list-map-sellers` (seller map PR 4, ADR-0074): the admin Sellers list, limited to the
 * sellers that the map's filters keep. Rule: the keys of the map; Selling and Not selling also need
 * `ordering.order.view`, a reason that speaks of products `catalog.product.view`, a postcode
 * `sellers.business-details.view` (`sellers` then writes the audit row, decision 7.3). The rows are those of the Sellers list and hold no postcode.
 */
export class ListMapSellers extends UseCase<MapSellersInput, MapSellersPage, MapSellersFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'dashboard.list-map-sellers',
    rule: { kind: 'permissions', allOf: SELLER_MAP_KEYS },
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
    const selected = await selectMapSellers(this.deps, context, input);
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
