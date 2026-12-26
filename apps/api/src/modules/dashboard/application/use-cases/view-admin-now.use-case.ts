import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, Temporal } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type PermissionKey,
  type UseCaseGate,
} from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import {
  ORDERING_ORDER_VIEW,
  type OrderingWorkQueueFacade,
  type OrdersInProgress,
} from '../../../ordering';
import type {
  KpiFailure,
  ReportingKpiFacade,
  TodayOrdersAnswer,
  TodaySalesAnswer,
} from '../../../reporting';
import { section, type KpiSection } from '../kpi-section';
import type { DashboardViewer, ViewerPermissions } from '../ports/viewer-permissions';
import { WorkQueueCache } from '../work-queue-cache';

/** How long one part may take before it answers `error`, as a work queue and a KPI section. */
export const NOW_TIMEOUT_MS = 1_500;

export interface OrdersInProgressAnswer {
  readonly countedAt: Temporal.Instant;
  readonly stages: OrdersInProgress;
}

/** A part is null when the viewer lacks its key. */
export interface AdminNowAnswer {
  readonly generatedAt: Temporal.Instant;
  /** Key `commission-payouts.settlement.view`. */
  readonly todaySales: KpiSection<TodaySalesAnswer> | null;
  /** Key `ordering.order.view`. */
  readonly todayOrders: KpiSection<TodayOrdersAnswer> | null;
  /** Key `ordering.order.view`. */
  readonly ordersInProgress: KpiSection<OrdersInProgressAnswer> | null;
}

export interface AdminNowDependencies {
  readonly viewer: ViewerPermissions;
  readonly reporting: Pick<
    ReportingKpiFacade,
    'resolvePeriod' | 'marketplaceTodaySales' | 'marketplaceTodayOrders'
  >;
  readonly ordering: Pick<OrderingWorkQueueFacade, 'ordersInProgress'>;
  readonly clock: Clock;
  /** {@link NOW_TIMEOUT_MS} outside tests. */
  readonly timeoutMs: number;
}

/** One part: its key, its cache and its owner's read. */
interface Part<T> {
  readonly name: string;
  /** The Market's day of a figure about today: part of the cache name. */
  readonly day: string | null;
  readonly key: PermissionKey;
  readonly cache: WorkQueueCache<T>;
  readonly read: (signal: AbortSignal) => Promise<Result<T, KpiFailure>>;
}

/**
 * `GET dashboard/admin/now` (dashboard v3, PR 2): "Today so far" and "Orders in progress", which do
 * not follow the page's period. Rule `own-resources`, as the work queue: no key of its own, each part
 * is asked only behind its owner's key and the owner checks it again; only a platform admin acting as
 * themselves. The parts run side by side, each with its own time limit, so one that fails leaves the
 * others standing.
 */
export class ViewAdminNow extends UseCase<Record<string, never>, AdminNowAnswer, AccessDenied> {
  static override readonly access: AccessDeclaration = {
    name: 'dashboard.view-admin-now',
    rule: { kind: 'own-resources' },
    // Not a seller route: the population check below refuses a seller in any state.
    whenSellerNotApproved: 'deny',
  };

  readonly #sales = new WorkQueueCache<TodaySalesAnswer>();
  readonly #orders = new WorkQueueCache<TodayOrdersAnswer>();
  readonly #inProgress = new WorkQueueCache<OrdersInProgressAnswer>();

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminNowDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<AdminNowAnswer, AccessDenied>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const viewer = await this.deps.viewer.describe(context);
    if (!viewer.ok) return err(viewer.error);
    if (viewer.value.population !== 'admin') return err({ code: 'access.denied' });
    const { reporting, ordering, clock } = this.deps;
    const now = clock.now();
    // The Market's day is part of the cache name, so yesterday's figure never outlives midnight.
    const today = reporting.resolvePeriod(context, 'today');
    const day = today.ok ? today.value.current.to : '';
    const part = <T>(one: Part<T>) => this.part(context, viewer.value, now, one);
    const [todaySales, todayOrders, ordersInProgress] = await Promise.all([
      part({
        name: 'today-sales',
        day,
        key: COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key,
        cache: this.#sales,
        read: () => reporting.marketplaceTodaySales(context),
      }),
      part({
        name: 'today-orders',
        day,
        key: ORDERING_ORDER_VIEW.key,
        cache: this.#orders,
        read: () => reporting.marketplaceTodayOrders(context),
      }),
      part({
        name: 'orders-in-progress',
        day: null,
        key: ORDERING_ORDER_VIEW.key,
        cache: this.#inProgress,
        read: async (signal) => {
          const counted = await ordering.ordersInProgress(context, { signal });
          return counted.ok ? ok({ countedAt: now, stages: counted.value }) : counted;
        },
      }),
    ]);
    return ok({ generatedAt: now, todaySales, todayOrders, ordersInProgress });
  }

  /**
   * One part behind its key: the answer kept for 60 seconds under the viewer's whole permission set
   * (as the work queue keeps its counts), or one read shared by whoever asks while it runs. A
   * failure is not kept.
   */
  private async part<T>(
    context: CallContext,
    viewer: DashboardViewer,
    now: Temporal.Instant,
    { name, day, key, cache, read }: Part<T>,
  ): Promise<KpiSection<T> | null> {
    if (!viewer.permissionKeys.includes(key)) return null;
    const cacheKey = {
      marketId: context.market.marketId,
      tenantId: context.market.tenantId,
      panel: 'admin' as const,
      permissionKeys: viewer.permissionKeys,
      sellerId: null,
      sellerAccessState: null,
      queue: day === null ? name : `${name}:${day}`,
    };
    const kept = cache.get(cacheKey, now);
    if (kept !== undefined) return { status: 'ok', value: kept.count };
    // The time limit is each caller's own wait, around the shared read: while a slow read runs on,
    // later loads wait for it instead of sending the same queries again.
    return section(`now.${name}`, this.deps.timeoutMs, () =>
      cache.shared(cacheKey, async () => {
        const answer = await read(AbortSignal.timeout(this.deps.timeoutMs));
        if (answer.ok) cache.set(cacheKey, answer.value, now);
        return answer;
      }),
    );
  }
}
