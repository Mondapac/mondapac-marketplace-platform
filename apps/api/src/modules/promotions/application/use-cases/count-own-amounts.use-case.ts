import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import {
  countOwnAmounts,
  type OwnAmountInput,
  type OwnAmountCounts,
  type OwnAmountDependencies,
} from '../own-amount-list-flow';
import type { PromotionListFailure } from '../promotion-list-flow';

export type { OwnAmountCounts };

/** `promotions.count-own-amounts`: how many areas or sellers each tab of that list holds. */
export class CountOwnAmounts extends UseCase<
  OwnAmountInput,
  OwnAmountCounts,
  PromotionListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.count-own-amounts',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwnAmountDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: OwnAmountInput,
  ): Promise<Result<OwnAmountCounts, PromotionListFailure>> {
    return countOwnAmounts(this.deps, context, input);
  }
}
