import type { CourierKeysOf } from '../../src/modules/shipping/infrastructure/courier-keys';

/** A courier's keys from values by field and Market; a Market without all of them has none. */
export const courierKeys =
  (fields: Readonly<Record<string, Readonly<Record<string, string>>>>): CourierKeysOf =>
  (marketId) =>
    Object.values(fields).every((values) => Object.hasOwn(values, marketId))
      ? {
          revision: JSON.stringify(Object.values(fields).map((values) => values[marketId])),
          get: (field) => fields[field]![marketId]!,
        }
      : null;
