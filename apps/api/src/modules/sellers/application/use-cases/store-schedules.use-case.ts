import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { StoreScheduleAnswer } from '../../domain/store-schedule-answer';
import type { SellersUnavailable } from '../draft/draft-support';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { MarketHoursSource } from '../ports/market-hours';
import { NO_STORE_HOURS, type StoreHoursRepository } from '../ports/store-hours.repository';
import { guarded } from '../store-settings/order-alerts';
import { localDateAt, scheduleOf } from '../store-settings/store-hours';
import { parseSellerIds, type SellerIdsRefused } from '../summaries/read-seller-summaries';

export interface StoreSchedulesInput {
  readonly sellerIds: readonly string[];
}

export type StoreSchedulesFailure = SellerIdsRefused | SellersUnavailable;
export type StoreSchedulesMap = ReadonlyMap<Id<'Seller'>, StoreScheduleAnswer>;

export interface StoreSchedulesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly storeHours: StoreHoursRepository;
  readonly marketHours: MarketHoursSource;
  readonly revisions: BusinessFileRevisionRepository;
  readonly clock: Clock;
}

/**
 * `storeSchedulesOf` (ADR-0064 decision 8): when each seller is open, for checkout, ordering,
 * shipping and the public store page. Rule `anonymous`: the hours are public and the answer is the
 * same for every caller. At most 100 ids, read in one unit. Not exposed over HTTP.
 */
export class StoreSchedules extends UseCase<
  StoreSchedulesInput,
  StoreSchedulesMap,
  StoreSchedulesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.store-schedules',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StoreSchedulesDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: StoreSchedulesInput,
  ): Promise<Result<StoreSchedulesMap, StoreSchedulesFailure>> {
    return storeSchedulesFor(this.deps, context, input);
  }
}

/** The read of {@link StoreSchedules}, shared with its system twin (the same answer). */
export async function storeSchedulesFor(
  deps: StoreSchedulesDependencies,
  context: CallContext,
  input: StoreSchedulesInput,
): Promise<Result<StoreSchedulesMap, StoreSchedulesFailure>> {
  const ids = parseSellerIds(input?.sellerIds);
  if (!ids.ok) return ids;
  const distinct = [...ids.value];
  if (distinct.length === 0) return ok(new Map());
  const { market } = context;
  return guarded(context, 'sellers.store-schedules.failed', async () => {
    const marketHours = await deps.marketHours.read(context);
    if (marketHours === null) return err({ code: 'sellers.unavailable' });
    // Two days back holds yesterday in every zone: its evening may still run.
    const now = deps.clock.now();
    const from = localDateAt(now, 'UTC').subtract({ days: 2 });
    return deps.unitOfWork.run<StoreSchedulesMap, StoreSchedulesFailure>(
      market,
      async () => {
        const zones = await deps.revisions.approvedZones(market, distinct);
        const hours = await deps.storeHours.findMany(market, distinct, from);
        return ok(
          new Map(
            distinct.map((sellerId): [Id<'Seller'>, StoreScheduleAnswer] => {
              const zone = zones.get(sellerId)?.operatingTimezone;
              if (zone === undefined) return [sellerId, { kind: 'no-approved-seller' }];
              if (!isKnownZone(zone, deps.clock)) return [sellerId, { kind: 'unreadable' }];
              const stored = hours.get(sellerId) ?? NO_STORE_HOURS;
              if (stored === 'unreadable') return [sellerId, { kind: 'unreadable' }];
              return [
                sellerId,
                { kind: 'schedule', schedule: scheduleOf(stored, zone, marketHours.week, now) },
              ];
            }),
          ),
        );
      },
      { readOnly: true },
    );
  });
}

function isKnownZone(zone: string, clock: Clock): boolean {
  try {
    localDateAt(clock.now(), zone);
    return true;
  } catch {
    return false;
  }
}
