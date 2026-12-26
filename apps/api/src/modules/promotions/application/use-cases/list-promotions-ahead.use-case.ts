import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { ComingUp, ComingUpQuery } from '../../../../platform/work-queue/coming-up';
import { countAdminWorkQueue } from '../../../../platform/work-queue/count-work-queue';
import { PROMOTIONS_PROMOTION_VIEW } from '../../contracts/permissions';
import type { PromotionAhead } from '../../contracts/promotions-reporting.facade';
import type { DiscountUseDependencies } from '../discount-use-flow';
import { isStillActive } from '../market-switch';

/**
 * `promotions.list-promotions-ahead` (dashboard plan PR 3): the platform's own live promotions and
 * coupon codes that start or end soon, for the admin dashboard's "Next 7 days". Names and times
 * only: no code, cost or budget. A seller's promotion, a paused one and one in test mode are not
 * among them; with promotions off there are none. Key `promotions.promotion.view`, platform admins
 * acting as themselves only.
 */
export class ListPromotionsAhead extends UseCase<
  ComingUpQuery,
  ComingUp<PromotionAhead>,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-promotions-ahead',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DiscountUseDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    query: ComingUpQuery,
  ): Promise<Result<ComingUp<PromotionAhead>, AccessDenied>> {
    const { deps } = this;
    return countAdminWorkQueue(
      { unitOfWork: deps.unitOfWork, counts: deps.discountUses },
      context,
      query,
      async (reader) =>
        deps.policy.settings(context.market) !== null && (await isStillActive(deps, context))
          ? reader.platformPromotionsAhead(context.market, query)
          : { items: [], total: 0 },
    );
  }
}
