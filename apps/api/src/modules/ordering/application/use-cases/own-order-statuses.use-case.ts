import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OwnOrderStatus } from '../../contracts/ordering.facade';
import type { OrderingDependencies } from '../checkout-flow';
import { customerAccountId } from '../customer-caller';
import { listOwnOrders, type ReadFailure } from '../read-flow';

/** How many of the newest own orders one status read looks at (a reference is found among them). */
export const OWN_ORDER_STATUS_WINDOW = 20;
/** How many orders one answer carries at most. */
export const MAX_OWN_ORDER_STATUSES = 5;
const REFERENCE = /^[A-Z0-9]{2,4}(?:-[A-Z0-9]{2,8}){1,3}$/;

/**
 * `ordering.own-order-statuses`: where the signed-in customer's own orders stand, for the buyer
 * assistant's `order_status` tool (stage 4). The customer's account always comes from the session,
 * never from the input; only the reference to look for does, and it is matched among the
 * customer's own newest orders only, so another buyer's reference answers like an unknown one.
 * The answer is the status of each order and the stage of each part with the store name: no
 * amount, no address, no pickup code, no tracking link, no line. Read only.
 */
export class OwnOrderStatuses extends UseCase<
  { readonly reference?: unknown },
  readonly OwnOrderStatus[],
  ReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.own-order-statuses',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly reference?: unknown },
  ): Promise<Result<readonly OwnOrderStatus[], ReadFailure>> {
    const accountId = customerAccountId(context);
    if (accountId === null) return err({ code: 'access.denied' } as const);
    let reference: string | null = null;
    if (input?.reference !== undefined && input.reference !== null) {
      const raw = typeof input.reference === 'string' ? input.reference.trim().toUpperCase() : '';
      if (!REFERENCE.test(raw)) {
        return err({
          code: 'validation.failed',
          fields: [{ path: 'reference', code: 'format' }],
        } as const);
      }
      reference = raw;
    }
    const page = await listOwnOrders(this.deps, context, accountId, {
      limit: OWN_ORDER_STATUS_WINDOW,
    });
    if (!page.ok) return page;
    const orders = page.value.orders
      .filter((order) => reference === null || order.reference === reference)
      .slice(0, MAX_OWN_ORDER_STATUSES);
    return ok(
      orders.map((order) => ({
        orderId: order.orderId,
        reference: order.reference,
        status: order.cancelledAt !== null ? 'cancelled' : order.status,
        placedAt: order.createdAt,
        parts: order.sellerOrders.map((part) => ({
          sellerId: part.sellerId,
          storeName: part.storeName,
          stage: part.stage,
          deliveryMethod: part.deliveryMethod,
        })),
      })),
    );
  }
}
