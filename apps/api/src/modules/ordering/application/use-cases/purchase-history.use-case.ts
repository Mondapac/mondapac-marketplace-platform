import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PurchaseFailure, PurchaseHistory } from '../../contracts/ordering-purchases.facade';
import type { PurchaseIdsDependencies } from '../purchase-ids-flow';

/**
 * `ordering.purchase-history`: the shops and Offers of a paid order, and those of the buyer's orders
 * before it, for the missions of the points program (marketing PR 6.5). Rule `system`. Ids only. An
 * order that is not paid is `ordering.facts-unavailable`.
 */
export class PurchaseHistoryQuery extends UseCase<
  { readonly orderId: string },
  PurchaseHistory,
  PurchaseFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.purchase-history',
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
    input: { readonly orderId: string },
  ): Promise<Result<PurchaseHistory, PurchaseFailure>> {
    const orderId = typeof input?.orderId === 'string' ? parseId<'Order'>(input.orderId) : null;
    if (orderId === null || !orderId.ok) return err({ code: 'validation.failed' });
    return this.deps.unitOfWork.run<PurchaseHistory, PurchaseFailure>(
      market,
      async () => {
        const read = await this.deps.purchases.purchaseHistory(market, orderId.value);
        if (read === null) return err({ code: 'ordering.order-not-found' });
        return read === 'unpaid' ? err({ code: 'ordering.facts-unavailable' }) : ok(read);
      },
      { readOnly: true },
    );
  }
}
