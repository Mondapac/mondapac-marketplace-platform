import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  approveLimit,
  type LimitFailure,
  type LimitVersion,
} from '../../../../platform/dated-limits';
import { PROMOTIONS_SETTINGS_MANAGE } from '../../contracts/permissions';
import type { PromotionLimit } from '../../domain/promotion-limits';
import type { PromotionLimitDependencies } from '../ports/promotion-limit-admin';

/** `promotions.approve-promotion-limit`: a second admin approves a change that needs one; it starts 72 hours later. */
export class ApprovePromotionLimit extends UseCase<
  { readonly id: unknown },
  LimitVersion<PromotionLimit>,
  LimitFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.approve-promotion-limit',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_SETTINGS_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly id: unknown }) {
    return approveLimit(this.deps, context, input);
  }
}
