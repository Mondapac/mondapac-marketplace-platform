import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OrderLabelsFailure } from '../../contracts/ordering-order-labels.facade';
import { ORDERING_SELLER_ORDER_VIEW } from '../../contracts/permissions';
import { parseOrderReference } from '../../domain/order-reference';
import { ownSellerId } from '../own-seller-id';
import type { OrderLabelsDependencies } from './order-labels.use-case';

interface Input {
  readonly reference: string;
}

/**
 * `ordering.own-order-of-reference` (accounting PR 2.4): the order of a reference the signed-in
 * seller typed, for the search box of its payout. Key `ordering.seller-order.view`. An order the
 * seller has no part in answers like an unknown one: null.
 */
export class OwnOrderOfReferenceQuery extends UseCase<
  Input,
  Id<'Order'> | null,
  OrderLabelsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.own-order-of-reference',
    rule: { kind: 'permissions', allOf: [ORDERING_SELLER_ORDER_VIEW.key] },
    whenSellerNotApproved: 'allow',
    whenActingAs: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderLabelsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<Id<'Order'> | null, OrderLabelsFailure>> {
    const sellerId = ownSellerId(context);
    if (sellerId === null) return err({ code: 'access.denied' });
    const reference = parseOrderReference(input?.reference);
    if (reference === null) return err({ code: 'validation.failed' });
    return this.deps.unitOfWork.run<Id<'Order'> | null, OrderLabelsFailure>(
      context.market,
      async () => ok(await this.deps.labels.orderOf(context.market, reference, sellerId)),
      { readOnly: true },
    );
  }
}
