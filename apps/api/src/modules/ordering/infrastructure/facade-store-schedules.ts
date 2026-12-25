import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  addOpenMinutes,
  deliverySpans,
  isStoreOpenAt,
  isWeekKeptBetween,
  nextOpeningAt,
  nextWorkingDayEnd,
  storeStateAt,
  type SellersFacade,
  type StoreSchedule,
} from '../../sellers';
import type { StoreHoursAnswer, StoreSchedules } from '../application/ports/store-schedules';
import type { StoreHours } from '../domain/store-hours';

/** {@link StoreHours} on a schedule of `sellers`, answered by the functions of its contract. */
export const storeHoursOf = (schedule: StoreSchedule): StoreHours => ({
  zone: schedule.zone,
  weekOf: schedule.weekOf,
  isOpenAt: (at) => isStoreOpenAt(schedule, at),
  nextOpeningAt: (at) => nextOpeningAt(schedule, at),
  addOpenMinutes: (from, minutes) => addOpenMinutes(schedule, from, minutes),
  deliverySpans: (from, to) => deliverySpans(schedule, from, to),
  isWeekKeptBetween: (from, to) => isWeekKeptBetween(schedule, from, to),
  nextWorkingDayEnd: (after) => nextWorkingDayEnd(schedule, after),
  extraMinutesAt: (at) =>
    schedule.shortStatus?.kind === 'busy' && storeStateAt(schedule, at).status === 'busy'
      ? schedule.shortStatus.extraMinutes
      : 0,
});

/** {@link StoreSchedules} through sellers' `storeSchedulesOf`, with the caller's own context. */
export class FacadeStoreSchedules implements StoreSchedules {
  constructor(private readonly sellers: Pick<SellersFacade, 'storeSchedulesOf'>) {}

  async hoursOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, StoreHoursAnswer> | null> {
    const read = await this.sellers.storeSchedulesOf(context, sellerIds).catch(() => null);
    if (read === null || !read.ok) return null;
    const hours = new Map<Id<'Seller'>, StoreHoursAnswer>();
    for (const sellerId of sellerIds) {
      const answer = read.value.get(sellerId);
      if (answer === undefined || answer.kind === 'unreadable') return null;
      hours.set(
        sellerId,
        answer.kind === 'schedule' ? storeHoursOf(answer.schedule) : 'no-approved-seller',
      );
    }
    return hours;
  }

  async unreadableOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlySet<Id<'Seller'>>> {
    const read = await this.sellers.storeSchedulesOf(context, sellerIds).catch(() => null);
    if (read === null || !read.ok) return new Set(sellerIds);
    return new Set(
      sellerIds.filter((id) => (read.value.get(id)?.kind ?? 'unreadable') === 'unreadable'),
    );
  }
}
