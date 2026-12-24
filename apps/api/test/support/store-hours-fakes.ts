import { Temporal } from '@mondapac/shared-kernel';
import {
  NO_STORE_HOURS,
  type NewStoreStatus,
  type StoredStoreHours,
  type StoreHoursRepository,
} from '../../src/modules/sellers/application/ports/store-hours.repository';

/** One open row as the read shows it. */
const shown = (status: NewStoreStatus): Partial<StoredStoreHours> => {
  if (status.kind === 'closed') {
    const { id, firstDate, lastDate, startsAt, message } = status;
    return { closedDays: { id, firstDate, lastDate, startsAt, message } };
  }
  return { shortStatus: status.kind === 'busy' ? { ...status, reason: null } : status };
};

/**
 * `StoreHoursRepository` over a map the test holds, so that its unit of work can roll it back.
 * `broken` makes every read fail. PostgreSQL is in test/db/seller-store-hours.db-spec.ts.
 */
export function inMemoryStoreHours(
  rows: () => Map<string, StoredStoreHours>,
  broken: () => boolean = () => false,
): StoreHoursRepository {
  const rowOf = (sellerId: string) => rows().get(sellerId) ?? NO_STORE_HOURS;
  const put = (sellerId: string, change: Partial<StoredStoreHours>) =>
    void rows().set(sellerId, { ...rowOf(sellerId), ...change });
  return {
    findMany: (_market, sellerIds, from) =>
      broken()
        ? Promise.reject(new Error('down'))
        : Promise.resolve(
            new Map(
              sellerIds.flatMap((id) => {
                const row = rows().get(id);
                if (row === undefined) return [];
                const specialDays = row.specialDays.filter(
                  (day) => Temporal.PlainDate.compare(day.date, from) >= 0,
                );
                return [[id, { ...row, specialDays }] as const];
              }),
            ),
          ),
    claim: (_market, sellerId, { expectedVersion }) => {
      const { version, hoursVersion } = rowOf(sellerId);
      if (hoursVersion !== expectedVersion) return Promise.resolve(false);
      put(sellerId, { version: version + 1, hoursVersion: hoursVersion + 1 });
      return Promise.resolve(true);
    },
    replace: (_market, sellerId, hours) => Promise.resolve(put(sellerId, hours)),
    claimStatus: (_market, sellerId) =>
      Promise.resolve(put(sellerId, { version: rowOf(sellerId).version + 1 })),
    addStatus: (_market, sellerId, status) => {
      const row = rowOf(sellerId);
      // The partial unique indexes: one open row of a group.
      if ((status.kind === 'closed' ? row.closedDays : row.shortStatus) !== null) {
        return Promise.reject(new Error('an open status of this kind is there already'));
      }
      return Promise.resolve(put(sellerId, shown(status)));
    },
    endStatus: (_market, sellerId, id) => {
      const { shortStatus, closedDays } = rowOf(sellerId);
      if (shortStatus?.id === id) put(sellerId, { shortStatus: null });
      else if (closedDays?.id === id) put(sellerId, { closedDays: null });
      else return Promise.resolve(false);
      return Promise.resolve(true);
    },
  };
}
