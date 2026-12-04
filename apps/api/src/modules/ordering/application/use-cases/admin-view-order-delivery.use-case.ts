import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AdminCarrierDetailView } from '../../../shipping';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ORDERING_ORDER_VIEW } from '../../contracts/permissions';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { CarrierDetailReader } from '../ports/carrier-detail.reader';
import type { OrderRepository } from '../ports/order.repository';
import { parseOrderId, type ReadFailure } from '../read-flow';

const logger = new Logger('AdminViewOrderDelivery');

export interface AdminOrderDeliveryDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly orders: OrderRepository;
  readonly carrierDetail: CarrierDetailReader;
}

/** The delivery detail of an order's seller parts, for the delivery section of the order page. */
export interface AdminOrderDeliveryView {
  /** False when the admin may not see carrier detail (no shipping key) or shipping failed. */
  readonly available: boolean;
  /** One entry per seller order that has a carrier booking, by seller order id. */
  readonly parts: ReadonlyMap<Id<'SellerOrder'>, AdminCarrierDetailView>;
}

/**
 * The courier and fleet cost of each seller part of one order (rule `permissions
 * [ordering.order.view]`; shipping checks its own key and the order key again). Advisory: a refusal
 * or failure of shipping answers `available: false` and the order page shows no courier detail.
 * Ordering never reads shipping's tables; it asks shipping's facade once per part.
 */
export class AdminViewOrderDelivery extends UseCase<
  { readonly orderId: unknown },
  AdminOrderDeliveryView,
  ReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.admin-view-order-delivery',
    rule: { kind: 'permissions', allOf: [ORDERING_ORDER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminOrderDeliveryDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly orderId: unknown },
  ): Promise<Result<AdminOrderDeliveryView, ReadFailure>> {
    const orderId = parseOrderId(input?.orderId);
    if (!orderId.ok) return orderId;
    const read = await this.deps.unitOfWork.run<readonly Id<'SellerOrder'>[], ReadFailure>(
      context.market,
      async () => {
        const order = await this.deps.orders.findById(context.market, orderId.value);
        return order === null
          ? err({ code: 'ordering.order-not-found' } as const)
          : ok(order.sellerOrders.map((seller) => seller.id));
      },
      { readOnly: true },
    );
    if (!read.ok) return read;
    try {
      const answers = await Promise.all(
        read.value.map(
          async (id) => [id, await this.deps.carrierDetail.detailOf(context, id)] as const,
        ),
      );
      if (answers.some(([, answer]) => !answer.available)) {
        return ok({ available: false, parts: new Map() });
      }
      const parts = new Map<Id<'SellerOrder'>, AdminCarrierDetailView>();
      for (const [id, answer] of answers) if (answer.detail !== null) parts.set(id, answer.detail);
      return ok({ available: true, parts });
    } catch (error) {
      logger.warn({ msg: 'ordering.admin-order-delivery-unavailable', error: String(error) });
      return ok({ available: false, parts: new Map() });
    }
  }
}
