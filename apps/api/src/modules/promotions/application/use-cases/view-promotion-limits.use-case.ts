import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { viewLimits, type LimitFailure, type LimitsView } from '../../../../platform/dated-limits';
import { PROMOTIONS_SETTINGS_VIEW } from '../../contracts/permissions';
import type { PromotionLimit } from '../../domain/promotion-limits';
import type { PromotionLimitDependencies } from '../ports/promotion-limit-admin';

/** `promotions.view-promotion-limits`: an admin reads the promotion limits, what is in force and what waits. */
export class ViewPromotionLimits extends UseCase<void, LimitsView<PromotionLimit>, LimitFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.view-promotion-limits',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_SETTINGS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewLimits(this.deps, context);
  }
}
