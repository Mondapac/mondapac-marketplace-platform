import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  changeLimit,
  type ChangeLimitInput,
  type LimitFailure,
  type LimitVersion,
} from '../../../../platform/dated-limits';
import { SELLERS_MINIMUM_ORDER_LIMIT_MANAGE } from '../../contracts/permissions';
import type { MinimumOrderLimit } from '../../domain/minimum-order';
import type { MinimumOrderLimitDependencies } from '../ports/minimum-order-limit-admin';

/** `sellers.change-minimum-order-limit`: an admin changes one of the highest minimum order: protected key, reason and two-step code. */
export class ChangeMinimumOrderLimit extends UseCase<
  ChangeLimitInput,
  LimitVersion<MinimumOrderLimit>,
  LimitFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.change-minimum-order-limit',
    rule: { kind: 'permissions', allOf: [SELLERS_MINIMUM_ORDER_LIMIT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MinimumOrderLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ChangeLimitInput) {
    return changeLimit(this.deps, context, input);
  }
}
