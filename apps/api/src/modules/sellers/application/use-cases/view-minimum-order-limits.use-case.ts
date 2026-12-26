import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { viewLimits, type LimitFailure, type LimitsView } from '../../../../platform/dated-limits';
import { SELLERS_SELLER_VIEW } from '../../contracts/permissions';
import type { MinimumOrderLimit } from '../../domain/minimum-order';
import type { MinimumOrderLimitDependencies } from '../ports/minimum-order-limit-admin';

/** `sellers.view-minimum-order-limits`: an admin reads the highest minimum order, what is in force and what waits. */
export class ViewMinimumOrderLimits extends UseCase<
  void,
  LimitsView<MinimumOrderLimit>,
  LimitFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.view-minimum-order-limits',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MinimumOrderLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewLimits(this.deps, context);
  }
}
