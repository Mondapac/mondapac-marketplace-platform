import { err, ok, type Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_SELLER_VIEW } from '../../contracts/permissions';
import { MAX_BULK_SELLER_IDS, type StoreBreaksMap } from '../../contracts/sellers.facade';
import { eveningBeforeMayRun, storeBreakAt, type StoreSchedule } from '../../domain/store-schedule';
import type { StoreBreakAnswer } from '../../domain/store-schedule-answer';
import type { SellersUnavailable } from '../draft/draft-support';
import { NO_STORE_HOURS, type StoreHoursRepository } from '../ports/store-hours.repository';
import { guarded } from '../store-settings/order-alerts';
import { localDateAt, scheduleOf } from '../store-settings/store-hours';
import { parseSellerIds, type SellerIdsRefused } from '../summaries/read-seller-summaries';
import type { StoreSchedulesDependencies } from './store-schedules.use-case';

export interface StoreBreaksInput {
  readonly sellerIds: readonly string[];
}

export type StoreBreaksFailure = SellerIdsRefused | SellersUnavailable;

/** How many sellers one round of statements reads: the repositories' own bound. */
const READ_BATCH = 100;

/**
 * `storeBreaksOf` (seller map PR 3): which of up to {@link MAX_BULK_SELLER_IDS} stores are paused
 * or closed for days now, for the admin reports. Only the open status rows are read; the hours
 * follow for the few stores whose closed days have just begun, as the evening before may still run. Rule
 * `permissions [sellers.seller.view]`, the key of the admin Sellers list: a read of this size is
 * not for every visitor. Not exposed over HTTP.
 */
export class StoreBreaks extends UseCase<StoreBreaksInput, StoreBreaksMap, StoreBreaksFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.store-breaks',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StoreSchedulesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: StoreBreaksInput,
  ): Promise<Result<StoreBreaksMap, StoreBreaksFailure>> {
    const ids = parseSellerIds(input?.sellerIds, MAX_BULK_SELLER_IDS);
    if (!ids.ok) return ids;
    const distinct = [...ids.value];
    if (distinct.length === 0) return ok(new Map());
    return guarded(context, 'sellers.store-breaks.failed', async () => {
      const marketHours = await this.deps.marketHours.read(context);
      if (marketHours === null) return err({ code: 'sellers.unavailable' });
      const now = this.deps.clock.now();
      return this.deps.unitOfWork.run<StoreBreaksMap, StoreBreaksFailure>(
        context.market,
        async () => {
          const answers = new Map<Id<'Seller'>, StoreBreakAnswer>();
          for (let start = 0; start < distinct.length; start += READ_BATCH) {
            const batch = distinct.slice(start, start + READ_BATCH);
            for (const [id, answer] of await this.read(context, batch, marketHours, now)) {
              answers.set(id, answer);
            }
          }
          return ok(answers);
        },
        { readOnly: true },
      );
    });
  }

  private async read(
    { market }: CallContext,
    sellerIds: readonly Id<'Seller'>[],
    marketHours: { readonly enabled: boolean; readonly week: StoreSchedule['week'] },
    now: Temporal.Instant,
  ): Promise<StoreBreaksMap> {
    const { revisions, storeHours } = this.deps;
    const zones = await revisions.approvedZones(market, sellerIds);
    // Switched off, no order looks at a store's status (R18), so no store is on a break.
    const statuses = marketHours.enabled
      ? await storeHours.openStatuses(market, sellerIds)
      : new Map<Id<'Seller'>, never>();
    const placed = [...statuses].filter(([id]) => zones.has(id));
    // A closing that has passed keeps its open row until the next is set, so most of them need nothing.
    const closing = placed.flatMap(([id, { closedDays }]) => {
      const waits = inKnownZone(
        () =>
          closedDays !== null &&
          eveningBeforeMayRun(closedDays, zones.get(id)!.operatingTimezone, now),
      );
      return waits === true ? [id] : [];
    });
    // Two days back holds yesterday in every zone: its evening may still run.
    const from = localDateAt(now, 'UTC').subtract({ days: 2 });
    const hours: Awaited<ReturnType<StoreHoursRepository['findMany']>> =
      closing.length === 0 ? new Map() : await storeHours.findMany(market, closing, from);
    return new Map(
      sellerIds.map((id): [Id<'Seller'>, StoreBreakAnswer] => {
        const zone = zones.get(id)?.operatingTimezone;
        if (zone === undefined) return [id, { kind: 'no-approved-seller' }];
        const status = statuses.get(id);
        if (status === undefined) return [id, { kind: 'none' }];
        const stored = hours.get(id) ?? { ...NO_STORE_HOURS, ...status };
        if (stored === 'unreadable') return [id, { kind: 'unreadable' }];
        const found = inKnownZone(() =>
          storeBreakAt(scheduleOf(stored, zone, marketHours.week, now), now),
        );
        if (found === UNKNOWN_ZONE) return [id, { kind: 'unreadable' }];
        return [id, found === null ? { kind: 'none' } : { kind: 'break', break: found, zone }];
      }),
    );
  }
}

const UNKNOWN_ZONE = Symbol('unknown zone');

/** Temporal refuses a zone this server does not know: a failure for that store only. */
function inKnownZone<T>(read: () => T): T | typeof UNKNOWN_ZONE {
  try {
    return read();
  } catch (error) {
    if (error instanceof RangeError) return UNKNOWN_ZONE;
    throw error;
  }
}
