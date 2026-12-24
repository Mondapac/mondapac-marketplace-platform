import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_STORE_HOURS_VIEW } from '../../contracts/permissions';
import { sellerActorOf } from '../draft/draft-support';
import { NO_STORE_HOURS } from '../ports/store-hours.repository';
import { guarded } from '../store-settings/order-alerts';
import {
  approvedZoneOf,
  calendarOf,
  localDateAt,
  storeHoursView,
  type StoreHoursFailure,
  type StoreHoursReadDependencies,
  type StoreHoursView,
} from '../store-settings/store-hours';

export type { StoreHoursView };

/**
 * `store-hours.read` (ADR-0064; seller panel upgrade PR 1.1): the store's weekly hours and its
 * special days from today on, with the Market's week a store without hours follows and the limits
 * of a save. Rule `permissions [sellers.store-hours.view]`, approved sellers only; the seller is
 * `ActorContext.sellerId`.
 */
export class StoreHoursRead extends UseCase<
  Record<string, never>,
  StoreHoursView,
  StoreHoursFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.store-hours-read',
    rule: { kind: 'permissions', allOf: [SELLERS_STORE_HOURS_VIEW.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StoreHoursReadDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<StoreHoursView, StoreHoursFailure>> {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    const { unitOfWork, storeHours, storeHoursLimits, marketHours, revisions, clock } = this.deps;
    return guarded(context, 'sellers.store-hours-read.failed', async () => {
      const limits = storeHoursLimits.limits(context.market);
      const market = await marketHours.read(context);
      if (limits === null || market === null) return err({ code: 'sellers.unavailable' });
      return unitOfWork.run<StoreHoursView, StoreHoursFailure>(
        context.market,
        async () => {
          const zone = await approvedZoneOf(revisions, context.market, owner.sellerId);
          if (zone === null) return err({ code: 'sellers.unavailable' });
          const today = localDateAt(clock.now(), zone);
          const found = await storeHours.findMany(context.market, [owner.sellerId], today);
          const stored = found.get(owner.sellerId) ?? NO_STORE_HOURS;
          const calendar = calendarOf(storeHoursLimits, context.market, zone, today, limits);
          return ok(
            storeHoursView(stored, stored.hoursVersion, { zone, market, limits, calendar }),
          );
        },
        { readOnly: true },
      );
    });
  }
}
