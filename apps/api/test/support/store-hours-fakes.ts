import { Temporal } from '@mondapac/shared-kernel';
import {
  NO_STORE_HOURS,
  type NewStoreStatus,
  type StoredStoreHours,
  type StoreHoursRepository,
} from '../../src/modules/sellers/application/ports/store-hours.repository';
import type { StoreHoursLimitsPolicy } from '../../src/modules/sellers/application/ports/store-hours-limits-policy';
import { SettingsStoreHoursLimits } from '../../src/modules/sellers/infrastructure/settings-store-hours-limits';
import type { MarketRegistry } from '../../src/platform/market-config/market-registry';
import type { StoreBreakHistory } from '../../src/modules/sellers/domain/selling-spans';
import type { PastPause } from '../../src/modules/sellers/domain/store-pauses';

/** The limits with no setting saved: each at the Market's config value. */
export const configStoreHoursLimits = (markets: MarketRegistry): StoreHoursLimitsPolicy =>
  new SettingsStoreHoursLimits(markets, {
    storeHoursLimits: ({ market }) =>
      Promise.resolve(markets.get(market.marketId).sellers?.storeHours ?? null),
  });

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
 * `broken` makes every read fail; `damaged` names stores whose rows do not agree; `pauses` is what the history read answers. PostgreSQL is in test/db/seller-store-hours.db-spec.ts.
 */
export function inMemoryStoreHours(
  rows: () => Map<string, StoredStoreHours>,
  broken: () => boolean = () => false,
  pauses: () => readonly PastPause[] = () => [],
  damaged: ReadonlySet<string> = new Set(),
  breaks: () => ReadonlyMap<string, StoreBreakHistory | 'too-many'> = () => new Map(),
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
              sellerIds.flatMap((id): [typeof id, StoredStoreHours | 'unreadable'][] => {
                if (damaged.has(id)) return [[id, 'unreadable']];
                const row = rows().get(id);
                if (row === undefined) return [];
                const specialDays = row.specialDays.filter(
                  (day) => Temporal.PlainDate.compare(day.date, from) >= 0,
                );
                return [[id, { ...row, specialDays }]];
              }),
            ),
          ),
    openStatuses: (_market, sellerIds) =>
      broken()
        ? Promise.reject(new Error('down'))
        : Promise.resolve(
            new Map(
              sellerIds.flatMap((id) => {
                const { shortStatus, closedDays } = rowOf(id);
                return shortStatus === null && closedDays === null
                  ? []
                  : [[id, { shortStatus, closedDays }] as const];
              }),
            ),
          ),
    pausesSince: (_market, _sellerId, from, limit) =>
      Promise.resolve(
        pauses()
          .filter((pause) => Temporal.Instant.compare(pause.until, from) > 0)
          .slice(0, limit),
      ),
    claim: (_market, sellerId, { expectedVersion }) => {
      const { version, hoursVersion } = rowOf(sellerId);
      if (hoursVersion !== expectedVersion) return Promise.resolve(false);
      put(sellerId, { version: version + 1, hoursVersion: hoursVersion + 1 });
      return Promise.resolve(true);
    },
    breaksSince: (_market, sellerIds) =>
      broken()
        ? Promise.reject(new Error('down'))
        : Promise.resolve(
            new Map(
              sellerIds.flatMap((id) => {
                const own = breaks().get(id);
                return own === undefined ? [] : [[id, own] as const];
              }),
            ),
          ),
    replace: (_market, sellerId, hours, from) => {
      const past = rowOf(sellerId).specialDays.filter(
        (day) => Temporal.PlainDate.compare(day.date, from) < 0,
      );
      return Promise.resolve(
        put(sellerId, { ...hours, specialDays: [...past, ...hours.specialDays] }),
      );
    },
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
