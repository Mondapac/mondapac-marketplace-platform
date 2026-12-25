import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  BuyerOrdersRequest,
  MoneyOnItsWayBack,
  PurchaseIdsFailure,
} from '../../contracts/ordering-purchases.facade';
import { isInstant, type PurchaseIdsDependencies } from '../purchase-ids-flow';

/**
 * `ordering.money-on-its-way-back`: whether a refund of a buyer's orders is on its way, with the ids of
 * the buyer's recent paid orders, before points are turned into a reward (marketing PR 6.3). Rule
 * `system`. Ids and a boolean only.
 */
export class MoneyOnItsWayBackQuery extends UseCase<
  BuyerOrdersRequest,
  MoneyOnItsWayBack,
  PurchaseIdsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.money-on-its-way-back',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PurchaseIdsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    { market }: CallContext,
    request: BuyerOrdersRequest,
  ): Promise<Result<MoneyOnItsWayBack, PurchaseIdsFailure>> {
    if (!parseId(request?.accountId).ok || !isInstant(request.since)) {
      return err({ code: 'validation.failed' });
    }
    const { purchases, unitOfWork } = this.deps;
    return unitOfWork.run<MoneyOnItsWayBack, PurchaseIdsFailure>(
      market,
      async () => ok(await purchases.moneyOnItsWayBack(market, request)),
      { readOnly: true },
    );
  }
}
