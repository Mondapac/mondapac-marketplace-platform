import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import {
  selectMapSellers,
  type MapSellersFailure,
  type MapSellersInput,
} from '../map-seller-selection';
import { SELLER_MAP_KEYS, type SellerMapDependencies } from '../seller-map-flow';

/** `dashboard.export-map-sellers` (seller map PR 4): the same sellers as the file of the Sellers list. */
export class ExportMapSellers extends UseCase<MapSellersInput, ExportFile, MapSellersFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'dashboard.export-map-sellers',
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
  ): Promise<Result<ExportFile, MapSellersFailure>> {
    const selected = await selectMapSellers(this.deps, context, input);
    if (!selected.ok) return selected;
    return this.deps.sellers.mapSellerExport(context, {
      sellerIds: selected.value.sellerIds,
      postcode: input.filter.postcode,
      list: input.list,
    });
  }
}
