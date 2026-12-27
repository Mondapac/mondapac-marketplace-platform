import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  cancelLimit,
  type LimitFailure,
  type LimitVersion,
} from '../../../../platform/dated-limits';
import { SELLERS_MINIMUM_ORDER_LIMIT_MANAGE } from '../../contracts/permissions';
import type { MinimumOrderLimit } from '../../domain/minimum-order';
import type { MinimumOrderLimitDependencies } from '../ports/minimum-order-limit-admin';

/** `sellers.cancel-minimum-order-limit`: an admin cancels a change before its start. */
export class CancelMinimumOrderLimit extends UseCase<
  { readonly id: unknown; readonly reason: unknown },
  LimitVersion<MinimumOrderLimit>,
  LimitFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.cancel-minimum-order-limit',
    rule: { kind: 'permissions', allOf: [SELLERS_MINIMUM_ORDER_LIMIT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MinimumOrderLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly id: unknown; readonly reason: unknown },
  ) {
    return cancelLimit(this.deps, context, input);
  }
}
