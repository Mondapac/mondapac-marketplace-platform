import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  viewLimitHistory,
  type LimitFailure,
  type LimitHistoryRow,
} from '../../../../platform/dated-limits';
import { SELLERS_SELLER_VIEW } from '../../contracts/permissions';
import type { MinimumOrderLimit } from '../../domain/minimum-order';
import type { MinimumOrderLimitDependencies } from '../ports/minimum-order-limit-admin';

/** `sellers.view-minimum-order-limit-history`: an admin reads the latest changes of the highest minimum order. */
export class ViewMinimumOrderLimitHistory extends UseCase<
  void,
  readonly LimitHistoryRow<MinimumOrderLimit>[],
  LimitFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.view-minimum-order-limit-history',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MinimumOrderLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewLimitHistory(this.deps, context);
  }
}
