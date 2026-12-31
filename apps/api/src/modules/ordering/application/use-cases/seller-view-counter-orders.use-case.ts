import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { sessionSellerOf } from '../../../../platform/work-queue/count-work-queue';
import type { SettingsFacade } from '../../../settings';
import { ORDERING_SELLER_ORDER_VIEW } from '../../contracts/permissions';
import { COUNTER_ORDERS_LIMIT, type CounterOrderRecord } from '../../domain/counter-orders';
import type { DeliveryMethod } from '../../domain/delivery-method';
import { settled } from '../order-labels';
import { orderUnitKey, type OrderLabels } from '../ports/order-labels';
import type { OrderingPolicy } from '../ports/ordering-policy';
import type { WaitingOrdersReader } from '../ports/waiting-orders.reader';

export interface SellerViewCounterOrdersDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly orders: WaitingOrdersReader;
  readonly policy: Pick<OrderingPolicy, 'acceptanceRules'>;
  /** Whether the platform has the Counter screen open for shops. */
  readonly settings: Pick<SettingsFacade, 'orderAlerts'>;
  readonly labels: Pick<OrderLabels, 'unitLabelsOf'>;
  readonly clock: Clock;
}

/** One product of the order; the names are null when the catalogue could not name it. */
export interface CounterLineView {
  readonly productName: string | null;
  readonly variantLabel: string | null;
  readonly quantity: number;
}

export interface CounterOrderView {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly reference: string;
  readonly method: DeliveryMethod;
  readonly acceptBy: Temporal.Instant | null;
  readonly lines: readonly CounterLineView[];
}

export interface CounterOrdersView {
  readonly manual: boolean;
  readonly waiting: number;
  readonly orders: readonly CounterOrderView[];
  readonly now: Temporal.Instant;
}

/** The platform closed the Counter screen for every shop. */
export type CounterScreenOff = { readonly code: 'ordering.counter-screen-off' };

const logger = new Logger('SellerViewCounterOrders');

/**
 * `ordering.seller-view-counter-orders` (panel sound, phase 3): the seller's own paid orders that
 * wait for an answer, for the Counter screen that stands in front of the shop's customers: the
 * reference, the delivery method, the deadline and the products, never the customer, an amount or
 * a pickup code. Rule: the key `ordering.seller-order.view`, the session's own seller only,
 * denied while the seller is not approved. Refused while the platform has the screen closed.
 * Settings or a store that cannot be read is `access.unavailable`, never "nothing waits"; a
 * product the catalogue cannot name keeps its order on the screen, without the name.
 */
export class SellerViewCounterOrders extends UseCase<
  Record<string, never>,
  CounterOrdersView,
  AccessDenied | CounterScreenOff
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.seller-view-counter-orders',
    rule: { kind: 'permissions', allOf: [ORDERING_SELLER_ORDER_VIEW.key] },
    whenSellerNotApproved: 'deny',
    whenActingAs: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerViewCounterOrdersDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<CounterOrdersView, AccessDenied | CounterScreenOff>> {
    const { unitOfWork, orders, policy, settings, clock } = this.deps;
    const sellerId = sessionSellerOf(context);
    if (sellerId === null) return err({ code: 'access.denied' });
    try {
      const { counterScreen } = await settings.orderAlerts(context);
      if (!counterScreen) return err({ code: 'ordering.counter-screen-off' });
      const rules = await policy.acceptanceRules(context);
      if (rules === null) return err({ code: 'access.unavailable' });
      const now = clock.now();
      const read = await unitOfWork.run(
        context.market,
        async () => ok(await orders.counterOf(context.market, sellerId, now, COUNTER_ORDERS_LIMIT)),
        { readOnly: true },
      );
      if (!read.ok) return err({ code: 'access.unavailable' });
      return ok({
        manual: rules.enabled,
        waiting: read.value.waiting,
        orders: await this.named(context, read.value.orders),
        now,
      });
    } catch (error) {
      logger.warn({
        msg: 'ordering.counter-orders-failed',
        // The class only, never the message: nothing of the store leaks.
        thrown: error instanceof Error ? error.constructor.name : typeof error,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'access.unavailable' });
    }
  }

  /** The product names, in one catalogue call after the unit has closed. */
  private async named(
    context: CallContext,
    orders: readonly CounterOrderRecord[],
  ): Promise<readonly CounterOrderView[]> {
    const units = new Map(
      orders.flatMap((order) =>
        order.lines.map(({ offerId, variantId }) => {
          const unit = { offerId, variantId };
          return [orderUnitKey(unit), unit] as const;
        }),
      ),
    );
    const [answer] = await Promise.allSettled([
      units.size === 0
        ? Promise.resolve(undefined)
        : this.deps.labels.unitLabelsOf(context, [...units.values()]),
    ]);
    const names = settled(context, 'unit-labels', answer);
    return orders.map(({ sellerOrderId, reference, method, acceptBy, lines }) => ({
      sellerOrderId,
      reference,
      method,
      acceptBy,
      lines: lines.map((line) => {
        const name = names?.get(orderUnitKey(line));
        return {
          productName: name?.productName ?? null,
          variantLabel: name?.variantLabel ?? null,
          quantity: line.quantity,
        };
      }),
    }));
  }
}
