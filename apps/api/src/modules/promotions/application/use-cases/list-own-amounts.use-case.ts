import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import {
  listOwnAmountPage,
  type OwnAmountInput,
  type OwnAmountPage,
  type OwnAmountDependencies,
} from '../own-amount-list-flow';
import type { PromotionListFailure } from '../promotion-list-flow';

export {
  OWN_AMOUNT_EXPORT_COLUMNS,
  OWN_AMOUNT_KINDS,
  OWN_AMOUNT_SORTS,
  OWN_AMOUNT_VIEWS,
  type OwnAmountKind,
  type OwnAmountPage,
  type OwnAmountRow,
} from '../own-amount-list-flow';

/** `promotions.list-own-amounts`: one page of the areas or the sellers with the free-delivery amount that applies to each. */
export class ListOwnAmounts extends UseCase<OwnAmountInput, OwnAmountPage, PromotionListFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-own-amounts',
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
  ): Promise<Result<OwnAmountPage, PromotionListFailure>> {
    return listOwnAmountPage(this.deps, context, input);
  }
}
