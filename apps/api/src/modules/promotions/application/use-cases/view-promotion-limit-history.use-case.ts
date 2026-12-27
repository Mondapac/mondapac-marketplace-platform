import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  viewLimitHistory,
  type LimitFailure,
  type LimitHistoryRow,
} from '../../../../platform/dated-limits';
import { PROMOTIONS_SETTINGS_VIEW } from '../../contracts/permissions';
import type { PromotionLimit } from '../../domain/promotion-limits';
import type { PromotionLimitDependencies } from '../ports/promotion-limit-admin';

/** `promotions.view-promotion-limit-history`: an admin reads the latest changes of the promotion limits. */
export class ViewPromotionLimitHistory extends UseCase<
  void,
  readonly LimitHistoryRow<PromotionLimit>[],
  LimitFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.view-promotion-limit-history',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_SETTINGS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewLimitHistory(this.deps, context);
  }
}
