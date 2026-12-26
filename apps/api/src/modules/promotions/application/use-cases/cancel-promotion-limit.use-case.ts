import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  cancelLimit,
  type LimitFailure,
  type LimitVersion,
} from '../../../../platform/dated-limits';
import { PROMOTIONS_SETTINGS_MANAGE } from '../../contracts/permissions';
import type { PromotionLimit } from '../../domain/promotion-limits';
import type { PromotionLimitDependencies } from '../ports/promotion-limit-admin';

/** `promotions.cancel-promotion-limit`: an admin cancels a change before its start. */
export class CancelPromotionLimit extends UseCase<
  { readonly id: unknown; readonly reason: unknown },
  LimitVersion<PromotionLimit>,
  LimitFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.cancel-promotion-limit',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_SETTINGS_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionLimitDependencies,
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
