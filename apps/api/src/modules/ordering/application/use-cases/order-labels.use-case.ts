import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  MAX_ORDER_LABELS,
  type OrderLabelsAnswer,
  type OrderLabelsFailure,
} from '../../contracts/ordering-order-labels.facade';
import { ORDERING_ORDER_VIEW } from '../../contracts/permissions';
import type { OrderLabelsReader } from '../ports/order-labels.reader';

export interface OrderLabelsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly labels: OrderLabelsReader;
}

interface Input {
  readonly orderIds: readonly string[];
  readonly sellerOrderIds: readonly string[];
}

/** The ids asked for, each once; null when the list is too long or holds anything but ids. */
export function labelIdsOf<K extends string>(asked: unknown): readonly Id<K>[] | null {
  if (!Array.isArray(asked) || asked.length > MAX_ORDER_LABELS) return null;
  const ids = new Set<Id<K>>();
  for (const value of asked as readonly unknown[]) {
    const id = parseId<K>(typeof value === 'string' ? value : '');
    if (!id.ok) return null;
    ids.add(id.value);
  }
  return [...ids];
}

/**
 * `ordering.order-labels` (accounting PR 0.2): the references of some orders and seller orders, to
 * name them on an admin page of a module that stores ids only. Key `ordering.order.view`, a
 * platform admin acting as themselves. The request is checked whole before the read.
 */
export class OrderLabelsQuery extends UseCase<Input, OrderLabelsAnswer, OrderLabelsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.order-labels',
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
  ): Promise<Result<OrderLabelsAnswer, OrderLabelsFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const orderIds = labelIdsOf<'Order'>(input?.orderIds);
    const sellerOrderIds = labelIdsOf<'SellerOrder'>(input?.sellerOrderIds);
    if (orderIds === null || sellerOrderIds === null) return err({ code: 'validation.failed' });
    if (orderIds.length + sellerOrderIds.length === 0) {
      return ok({ orders: new Map(), sellerOrders: new Map() });
    }
    return this.deps.unitOfWork.run<OrderLabelsAnswer, OrderLabelsFailure>(
      context.market,
      async () => ok(await this.deps.labels.labelsOf(context.market, orderIds, sellerOrderIds)),
      { readOnly: true },
    );
  }
}
