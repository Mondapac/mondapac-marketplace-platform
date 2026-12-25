import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_SELLER_VIEW } from '../../contracts/permissions';
import { pauseTotals, pauseWindowStart, type PauseTotals } from '../../domain/store-pauses';
import {
  storeStateAt,
  type SpecialDay,
  type StoreState,
  type WeeklyPeriod,
  type ShortStatus,
} from '../../domain/store-schedule';
import type { StoredClosedDays, StoredShortStatus } from '../../domain/store-status';
import { NO_STORE_HOURS } from '../ports/store-hours.repository';
import { guarded } from '../store-settings/order-alerts';
import {
  approvedZoneOf,
  localDateAt,
  scheduleOf,
  type StoreHoursReadDependencies,
} from '../store-settings/store-hours';

export interface ViewStoreHoursInput {
  readonly sellerId?: unknown;
}

export interface AdminStoreHoursView {
  /** The Market's switch: off, nothing here has any effect on orders. */
  readonly enabled: boolean;
  readonly zone: string;
  /** Null: the store follows {@link marketWeek}. */
  readonly week: readonly WeeklyPeriod[] | null;
  readonly marketWeek: readonly WeeklyPeriod[];
  /** From today on, by date. */
  readonly specialDays: readonly SpecialDay[];
  readonly state: StoreState;
  /** The busy time or pause in force. */
  readonly shortStatus: (ShortStatus & Pick<StoredShortStatus, 'reason'>) | null;
  /** In force or planned. */
  readonly closedDays: Omit<StoredClosedDays, 'id'> | null;
  readonly pauses: PauseTotals & {
    /** There were more pauses than one read adds up: the totals are too low. */
    readonly more: boolean;
  };
}

export type ViewStoreHoursFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'file.not-found' }
  | { readonly code: 'sellers.unavailable' };

export type ViewStoreHoursDependencies = Omit<StoreHoursReadDependencies, 'storeHoursLimits'>;

/** Far above what a store does in the window (more than thirty pauses a day). */
const PAUSES_MAX = 1000;

/**
 * `sellers.view-store-hours` (ADR-0064 decision 10; seller panel upgrade PR 1.7): the admin read of
 * a store's opening hours, its status now and how much it was paused in the last 30 days. Rule
 * `permissions [sellers.seller.view]`; admin population only. Read only: an admin never changes a
 * store's hours here. A seller that is unknown, of another Market or not approved yet (its hours
 * have no zone) is `file.not-found`.
 */
export class ViewStoreHoursUseCase extends UseCase<
  ViewStoreHoursInput,
  AdminStoreHoursView,
  ViewStoreHoursFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.view-store-hours',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ViewStoreHoursDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ViewStoreHoursInput,
  ): Promise<Result<AdminStoreHoursView, ViewStoreHoursFailure>> {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const raw = (input ?? {}).sellerId;
    const seller = typeof raw === 'string' ? parseId<'Seller'>(raw) : null;
    if (seller === null || !seller.ok) return err({ code: 'file.not-found' });
    const sellerId = seller.value;
    const { unitOfWork, storeHours, marketHours, revisions, clock } = this.deps;
    return guarded(context, 'sellers.view-store-hours.failed', async () => {
      const market = await marketHours.read(context);
      if (market === null) return err({ code: 'sellers.unavailable' });
      const now = clock.now();
      return unitOfWork.run<AdminStoreHoursView, ViewStoreHoursFailure>(
        context.market,
        async () => {
          const zone = await approvedZoneOf(revisions, context.market, sellerId);
          if (zone === null) return err({ code: 'file.not-found' });
          const from = pauseWindowStart(now);
          // The special days of the window too: they say how long a pause was in opening hours.
          const since = localDateAt(from, zone).subtract({ days: 1 });
          const found = await storeHours.findMany(context.market, [sellerId], since);
          const stored = found.get(sellerId) ?? NO_STORE_HOURS;
          const pauses = await storeHours.pausesSince(
            context.market,
            sellerId,
            from,
            PAUSES_MAX + 1,
          );
          const schedule = scheduleOf(stored, zone, market.week, now);
          const today = localDateAt(now, zone).toString();
          const { shortStatus: short, closedDays: closed } = stored;
          // ISO dates: text order is date order.
          return ok({
            enabled: market.enabled,
            zone,
            week: stored.week,
            marketWeek: market.week,
            specialDays: stored.specialDays.filter(({ date }) => date.toString() >= today),
            state: storeStateAt(schedule, now),
            shortStatus: schedule.shortStatus === null ? null : short,
            closedDays: closed === null || closed.lastDate.toString() < today ? null : closed,
            pauses: {
              ...pauseTotals(pauses.slice(0, PAUSES_MAX), schedule, now),
              more: pauses.length > PAUSES_MAX,
            },
          });
        },
        { readOnly: true },
      );
    });
  }
}
