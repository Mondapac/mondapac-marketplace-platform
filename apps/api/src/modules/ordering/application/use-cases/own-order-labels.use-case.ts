import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  OrderLabelsAnswer,
  OrderLabelsFailure,
} from '../../contracts/ordering-order-labels.facade';
import { ORDERING_SELLER_ORDER_VIEW } from '../../contracts/permissions';
import { ownSellerId } from '../own-seller-id';
import { labelIdsOf, type OrderLabelsDependencies } from './order-labels.use-case';

interface Input {
  readonly sellerOrderIds: readonly string[];
}

/**
 * `ordering.own-order-labels` (accounting PR 2.4): the references of some of the signed-in seller's
 * own seller orders, to name them in its payout. Key `ordering.seller-order.view`; the seller is
 * always the session's, so another seller's order is absent like an unknown one.
 */
export class OwnOrderLabelsQuery extends UseCase<Input, OrderLabelsAnswer, OrderLabelsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.own-order-labels',
    rule: { kind: 'permissions', allOf: [ORDERING_SELLER_ORDER_VIEW.key] },
    // A suspended seller still reads its payouts; a reference shows nothing more of the order.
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
  ): Promise<Result<OrderLabelsAnswer, OrderLabelsFailure>> {
    const sellerId = ownSellerId(context);
    if (sellerId === null) return err({ code: 'access.denied' });
    const ids = labelIdsOf<'SellerOrder'>(input?.sellerOrderIds);
    if (ids === null) return err({ code: 'validation.failed' });
    if (ids.length === 0) return ok({ orders: new Map(), sellerOrders: new Map() });
    return this.deps.unitOfWork.run<OrderLabelsAnswer, OrderLabelsFailure>(
      context.market,
      async () => ok(await this.deps.labels.labelsOf(context.market, [], ids, sellerId)),
      { readOnly: true },
    );
  }
}
