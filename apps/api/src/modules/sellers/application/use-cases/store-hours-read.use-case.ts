import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_STORE_HOURS_VIEW } from '../../contracts/permissions';
import { sellerActorOf } from '../draft/draft-support';
import {
  draftingStandingOf,
  type DraftingEligibilityDependencies,
} from '../drafting/drafting-eligibility';
import { guarded } from '../store-settings/order-alerts';
import {
  calendarOf,
  localDateAt,
  ownZoneOf,
  storedHoursOf,
  storeHoursView,
  type StoreHoursDraftingFailure,
  type StoreHoursReadDependencies,
  type StoreHoursView,
} from '../store-settings/store-hours';

export type { StoreHoursView };

export type StoreHoursPageDependencies = StoreHoursReadDependencies &
  DraftingEligibilityDependencies;

/**
 * `store-hours.read` (ADR-0064; seller panel upgrade PR 1.1): the store's weekly hours and its
 * special days from today on, with the Market's week a store without hours follows and the limits
 * of a save. Rule `permissions [sellers.store-hours.view]`; the seller is `ActorContext.sellerId`,
 * approved, or waiting with an application it sent (the drafting contract, ADR-0071 decision 2).
 */
export class StoreHoursRead extends UseCase<
  Record<string, never>,
  StoreHoursView,
  StoreHoursDraftingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.store-hours-read',
    rule: { kind: 'permissions', allOf: [SELLERS_STORE_HOURS_VIEW.key] },
    whenSellerNotApproved: 'allow',
    whenActingAs: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StoreHoursPageDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<StoreHoursView, StoreHoursDraftingFailure>> {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    const { unitOfWork, storeHours, storeHoursLimits, marketHours, revisions, clock } = this.deps;
    return guarded(context, 'sellers.store-hours-read.failed', async () => {
      const standing = await draftingStandingOf(this.deps, context, owner.sellerId);
      if (!standing.ok) return standing;
      const limits = await storeHoursLimits.limits(context);
      const market = await marketHours.read(context);
      if (limits === null || market === null) return err({ code: 'sellers.unavailable' });
      return unitOfWork.run<StoreHoursView, StoreHoursDraftingFailure>(
        context.market,
        async () => {
          const zone = await ownZoneOf(revisions, context.market, owner.sellerId, standing.value);
          if (zone === null) return err({ code: 'sellers.unavailable' });
          const today = localDateAt(clock.now(), zone);
          const stored = await storedHoursOf(storeHours, context.market, owner.sellerId, today);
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
