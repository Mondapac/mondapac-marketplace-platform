import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  changeLimit,
  type ChangeLimitInput,
  type LimitFailure,
  type LimitVersion,
} from '../../../../platform/dated-limits';
import { PROMOTIONS_SETTINGS_MANAGE } from '../../contracts/permissions';
import type { PromotionLimit } from '../../domain/promotion-limits';
import type { PromotionLimitDependencies } from '../ports/promotion-limit-admin';

/** `promotions.change-promotion-limit`: an admin changes one of the promotion limits: protected key, reason and two-step code. */
export class ChangePromotionLimit extends UseCase<
  ChangeLimitInput,
  LimitVersion<PromotionLimit>,
  LimitFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.change-promotion-limit',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_SETTINGS_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ChangeLimitInput) {
    return changeLimit(this.deps, context, input);
  }
}
