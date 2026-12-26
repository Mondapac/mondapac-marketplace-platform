import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { OrderLabelsFailure } from '../../contracts/ordering-order-labels.facade';
import { ORDERING_ORDER_VIEW } from '../../contracts/permissions';
import { parseOrderReference } from '../../domain/order-reference';
import type { OrderLabelsDependencies } from './order-labels.use-case';

interface Input {
  readonly reference: string;
}

/**
 * `ordering.order-of-reference` (accounting PR 0.2): the order of a typed reference, for the search
 * box of an admin list that stores order ids only. Key `ordering.order.view`, a platform admin
 * acting as themselves. Another Market's reference answers like an unknown one: null.
 */
export class OrderOfReferenceQuery extends UseCase<Input, Id<'Order'> | null, OrderLabelsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.order-of-reference',
    rule: { kind: 'permissions', allOf: [ORDERING_ORDER_VIEW.key] },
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
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const reference = parseOrderReference(input?.reference);
    if (reference === null) return err({ code: 'validation.failed' });
    return this.deps.unitOfWork.run<Id<'Order'> | null, OrderLabelsFailure>(
      context.market,
      async () => ok(await this.deps.labels.orderOf(context.market, reference)),
      { readOnly: true },
    );
  }
}
