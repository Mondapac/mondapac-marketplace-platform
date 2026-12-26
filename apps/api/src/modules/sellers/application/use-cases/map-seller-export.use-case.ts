import type { CallContext } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import { SELLER_ACCESS_VIEW } from '../../../identity';
import { SELLERS_SELLER_VIEW } from '../../contracts/permissions';
import {
  mapSellerLimit,
  type MapSellerListDependencies,
  type MapSellerListInput,
} from '../map-seller-limit';
import { exportSellers, type SellerSuperListFailure } from '../seller-super-list-flow';

/** `sellers.map-seller-export` (seller map PR 4): the same sellers as the file of the Sellers list. */
export class MapSellerExport extends UseCase<
  MapSellerListInput,
  ExportFile,
  SellerSuperListFailure | AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.map-seller-export',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_VIEW.key, SELLER_ACCESS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MapSellerListDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: MapSellerListInput) {
    const limit = await mapSellerLimit(this.deps, context, input);
    return limit.ok ? exportSellers(this.deps, context, input.list, limit.value) : limit;
  }
}
