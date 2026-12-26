import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import {
  changeOwnAmounts,
  type ChangeOwnAmountsInput,
  type OwnAmountsChanged,
  type OwnAmountDependencies,
} from '../own-amount-list-flow';
import type { PromotionListFailure } from '../promotion-list-flow';

export { MAX_BULK_AMOUNTS, OWN_AMOUNT_ACTIONS } from '../own-amount-list-flow';

/** `promotions.change-own-amounts`: sets or clears the free-delivery amount of many areas or sellers, all or none (a lower amount anywhere needs a fresh two-step code). */
export class ChangeOwnAmounts extends UseCase<
  ChangeOwnAmountsInput,
  OwnAmountsChanged,
  PromotionListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.change-own-amounts',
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
    input: ChangeOwnAmountsInput,
  ): Promise<Result<OwnAmountsChanged, PromotionListFailure>> {
    return changeOwnAmounts(this.deps, context, input);
  }
}
