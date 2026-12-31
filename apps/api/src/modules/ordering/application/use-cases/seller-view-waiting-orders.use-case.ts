import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, Temporal } from '@mondapac/shared-kernel';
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
import {
  needsBusinessHours,
  waitingOrdersOf,
  type WaitingOrders,
} from '../../domain/waiting-orders';
import type { OrderingPolicy } from '../ports/ordering-policy';
import type { SellerZones } from '../ports/seller-zones';
import type { StoreSchedules } from '../ports/store-schedules';
import type { WaitingOrdersReader } from '../ports/waiting-orders.reader';

export interface SellerViewWaitingOrdersDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly orders: WaitingOrdersReader;
  readonly policy: Pick<OrderingPolicy, 'acceptanceRules'>;
  /** Whether scheduled and pickup orders repeat outside business hours. */
  readonly settings: Pick<SettingsFacade, 'orderAlerts'>;
  readonly zones: SellerZones;
  /** The store's own hours, asked only while the Market's store hours switch is on. */
  readonly storeSchedules: StoreSchedules;
  readonly clock: Clock;
}

/** The waiting orders with the server's clock: the panel measures its own clock against it. */
export interface WaitingOrdersView extends WaitingOrders {
  readonly now: Temporal.Instant;
}

const logger = new Logger('SellerViewWaitingOrders');

/**
 * `ordering.seller-view-waiting-orders` (panel sound, phase 1): how many of the seller's own paid
 * orders wait for an answer and until when, for the ring that repeats until they are answered.
 * Counts and times only: no order id, customer or amount. Rule: the key
 * `ordering.seller-order.view`, the session's own seller only, denied while the seller is not
 * approved. The seller's zone is read only while a scheduled or pickup order waits
 * and those ring in business hours only: the Market's, or the store's own opening hours and status
 * while the Market's store hours switch is on (ADR-0064). Settings, a zone, hours or a store that
 * cannot be read is `access.unavailable`, never "nothing waits": the panel then rings on its
 * notices instead.
 */
export class SellerViewWaitingOrders extends UseCase<
  Record<string, never>,
  WaitingOrdersView,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.seller-view-waiting-orders',
    rule: { kind: 'permissions', allOf: [ORDERING_SELLER_ORDER_VIEW.key] },
    whenSellerNotApproved: 'deny',
    whenActingAs: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerViewWaitingOrdersDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<WaitingOrdersView, AccessDenied>> {
    const { unitOfWork, orders, policy, settings, zones, storeSchedules, clock } = this.deps;
    const sellerId = sessionSellerOf(context);
    if (sellerId === null) return err({ code: 'access.denied' });
    try {
      const rules = await policy.acceptanceRules(context);
      if (rules === null) return err({ code: 'access.unavailable' });
      const { outsideHours } = await settings.orderAlerts(context);
      const now = clock.now();
      const read = await unitOfWork.run(
        context.market,
        async () => ok(await orders.ofSeller(context.market, sellerId, now)),
        { readOnly: true },
      );
      if (!read.ok) return err({ code: 'access.unavailable' });
      let repeatAll = outsideHours;
      let zone: string | null = null;
      if (!outsideHours && needsBusinessHours(read.value)) {
        const hours = rules.storeHoursEnabled
          ? await storeSchedules.hoursOf(context, [sellerId])
          : undefined;
        if (hours === null) return err({ code: 'access.unavailable' });
        const store = hours?.get(sellerId) ?? 'no-approved-seller';
        if (store === 'no-approved-seller') zone = await zones.zoneOf(context, sellerId);
        else repeatAll = store.isOpenAt(now);
      }
      return ok({ ...waitingOrdersOf(read.value, rules, now, zone, repeatAll), now });
    } catch (error) {
      logger.warn({
        msg: 'ordering.waiting-orders-failed',
        // The class only, never the message: nothing of the store leaks.
        thrown: error instanceof Error ? error.constructor.name : typeof error,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'access.unavailable' });
    }
  }
}
