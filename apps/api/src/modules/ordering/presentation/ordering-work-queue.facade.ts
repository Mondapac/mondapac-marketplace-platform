import type { CallContext } from '@mondapac/shared-kernel';
import type { WorkQueueCountQuery } from '../../../platform/work-queue/work-queue-count';
import type { CountLateDeliveries } from '../application/use-cases/count-late-deliveries.use-case';
import type { CountPendingRefunds } from '../application/use-cases/count-pending-refunds.use-case';
import type { CountFailedPayments } from '../application/use-cases/count-failed-payments.use-case';
import type { CountSellerLateOrders } from '../application/use-cases/count-seller-late-orders.use-case';
import type { CountSellerAwaitingAcceptance } from '../application/use-cases/count-seller-awaiting-acceptance.use-case';
import type { CountSellerPickupsUncollected } from '../application/use-cases/count-seller-pickups-uncollected.use-case';
import type { CountSellerToShipToday } from '../application/use-cases/count-seller-to-ship-today.use-case';
import type { CountAwaitingAcceptance } from '../application/use-cases/count-awaiting-acceptance.use-case';
import type { CountPickupsUncollected } from '../application/use-cases/count-pickups-uncollected.use-case';
import type { CountDeliveryProblems } from '../application/use-cases/count-delivery-problems.use-case';
import type { CountCostOverCap } from '../application/use-cases/count-cost-over-cap.use-case';
import type { CountOrdersInProgress } from '../application/use-cases/count-orders-in-progress.use-case';
import type { OrderingWorkQueueFacade } from '../contracts';

/** Passes the caller's `CallContext` unchanged to the use case, so the gate runs. */
export class OrderingWorkQueueFacadeImplementation implements OrderingWorkQueueFacade {
  constructor(
    private readonly late: CountLateDeliveries,
    private readonly refunds: CountPendingRefunds,
    private readonly failed: CountFailedPayments,
    private readonly sellerLate: CountSellerLateOrders,
    private readonly sellerToShip: CountSellerToShipToday,
    private readonly sellerPickups: CountSellerPickupsUncollected,
    private readonly sellerAwaiting: CountSellerAwaitingAcceptance,
    private readonly awaiting: CountAwaitingAcceptance,
    private readonly pickups: CountPickupsUncollected,
    private readonly problems: CountDeliveryProblems,
    private readonly overCap: CountCostOverCap,
    private readonly inProgress: CountOrdersInProgress,
  ) {}

  lateDeliveries(context: CallContext, query: WorkQueueCountQuery) {
    return this.late.execute(context, query);
  }

  pendingRefunds(context: CallContext, query: WorkQueueCountQuery) {
    return this.refunds.execute(context, query);
  }

  failedPayments(context: CallContext, query: WorkQueueCountQuery) {
    return this.failed.execute(context, query);
  }

  awaitingAcceptance(context: CallContext, query: WorkQueueCountQuery) {
    return this.awaiting.execute(context, query);
  }

  pickupsUncollected(context: CallContext, query: WorkQueueCountQuery) {
    return this.pickups.execute(context, query);
  }

  deliveryProblems(context: CallContext, query: WorkQueueCountQuery) {
    return this.problems.execute(context, query);
  }

  costOverCap(context: CallContext, query: WorkQueueCountQuery) {
    return this.overCap.execute(context, query);
  }

  ordersInProgress(context: CallContext, query: Pick<WorkQueueCountQuery, 'signal'>) {
    return this.inProgress.execute(context, query);
  }

  sellerLateOrders(context: CallContext, query: WorkQueueCountQuery) {
    return this.sellerLate.execute(context, query);
  }

  sellerToShipToday(context: CallContext, query: WorkQueueCountQuery) {
    return this.sellerToShip.execute(context, query);
  }

  sellerPickupsUncollected(context: CallContext, query: WorkQueueCountQuery) {
    return this.sellerPickups.execute(context, query);
  }

  sellerAwaitingAcceptance(context: CallContext, query: WorkQueueCountQuery) {
    return this.sellerAwaiting.execute(context, query);
  }
}
