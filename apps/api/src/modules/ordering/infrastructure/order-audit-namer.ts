import type { Id } from '@mondapac/shared-kernel';
import type { AuditTargetNamer } from '../../../platform/audit/audit-target-names';
import type { OrderingOrderLabelsFacade } from '../contracts/ordering-order-labels.facade';

const ORDER = 'ordering.order';
const SELLER_ORDER = 'ordering.seller-order';

/**
 * Names orders and seller orders in the admin's audit by the number people use (`MP-7K3D-9QXA`),
 * and finds an order by it. The facade checks `ordering.order.view` with the caller's context; a
 * refusal names nothing.
 */
export function orderAuditNamer(labels: OrderingOrderLabelsFacade): AuditTargetNamer {
  return {
    targetTypes: [ORDER, SELLER_ORDER],
    async namesOf(context, targetType, ids) {
      const ofOrders = targetType === ORDER;
      const answer = await labels.orderLabels(context, {
        orderIds: ofOrders ? (ids as Id<'Order'>[]) : [],
        sellerOrderIds: ofOrders ? [] : (ids as Id<'SellerOrder'>[]),
      });
      if (!answer.ok) return new Map();
      return ofOrders
        ? answer.value.orders
        : new Map([...answer.value.sellerOrders].map(([id, order]) => [id, order.reference]));
    },
    async find(context, text) {
      const answer = await labels.orderOfReference(context, { reference: text });
      return answer.ok ? answer.value : null;
    },
  };
}
