import type { MarketId } from '@mondapac/shared-kernel';
import type { CourierKeysOf } from '../../src/modules/shipping/infrastructure/courier-keys';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { LiveCourierSwitches } from '../../src/platform/market-config/courier-switches';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from './test-config';

/** The test Markets with Mondapac Drive switched on; the Markets' own files may say off. */
export const marketsWithDriveOn = (): MarketRegistry =>
  new MarketRegistry(
    new Map(
      [...loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS)].map(([marketId, market]) => {
        const { shipping } = market;
        const realTimeCarrier = { ...shipping!.realTimeCarrier!, enabled: true };
        return [marketId, { ...market, shipping: { ...shipping, realTimeCarrier } }];
      }),
    ),
  );

/** As after a first read that found no switch stored: the Markets' files count. */
export const readNoSwitches = (switches: LiveCourierSwitches): LiveCourierSwitches => {
  for (const id of TEST_MARKET_IDS) switches.publish(id as MarketId, new Map());
  return switches;
};

/** The couriers' switches of the Markets' files. */
export const switchesOfFile = (markets: Pick<MarketRegistry, 'get'>): LiveCourierSwitches =>
  readNoSwitches(new LiveCourierSwitches(markets));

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
