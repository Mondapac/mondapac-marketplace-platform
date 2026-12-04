import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OrderingDependencies } from '../checkout-flow';
import { customerAccountId } from '../customer-caller';
import type { OwnOrderTabCounts } from '../../domain/order-views';
import type { ReadFailure } from '../read-flow';

/** The signed-in customer's paid orders per Orders tab: all, in progress, delivered, cancelled. */
export class CountOwnOrders extends UseCase<Record<string, never>, OwnOrderTabCounts, ReadFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.count-own-orders',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<OwnOrderTabCounts, ReadFailure>> {
    const accountId = customerAccountId(context);
    if (accountId === null) return err({ code: 'access.denied' } as const);
    return this.deps.unitOfWork.run<OwnOrderTabCounts, ReadFailure>(
      context.market,
      async () => ok(await this.deps.orders.countOwnTabs(context.market, accountId)),
      { readOnly: true },
    );
  }
}
