import type { CallContext } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import { SELLER_ACCESS_VIEW } from '../../../identity';
import { SELLERS_SELLER_VIEW } from '../../contracts/permissions';
import {
  mapSellerLimit,
  type MapSellerListDependencies,
  type MapSellerListInput,
} from '../map-seller-limit';
import {
  listSellers,
  type SellerSuperListFailure,
  type SellerSuperListPage,
} from '../seller-super-list-flow';

export type {
  MapSellerListDependencies,
  MapSellerListInput,
  SellerSuperListFailure,
  SellerSuperListPage,
};

/**
 * `sellers.map-seller-list` (seller map PR 4, ADR-0074): the Sellers list limited to the sellers the
 * filters of the seller map left. `dashboard` works those out, because Selling needs the orders and
 * `sellers` may not import `reporting`. The status is always shown, so its key is part of the rule.
 * Never over HTTP itself.
 */
export class MapSellerList extends UseCase<
  MapSellerListInput,
  SellerSuperListPage,
  SellerSuperListFailure | AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.map-seller-list',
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
    return limit.ok ? listSellers(this.deps, context, input.list, limit.value) : limit;
  }
}
