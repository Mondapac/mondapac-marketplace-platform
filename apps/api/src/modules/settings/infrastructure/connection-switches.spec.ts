import { LiveCourierSwitches } from '../../../platform/market-config/courier-switches';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { marketsWithDriveOn, switchesOfFile } from '../../../../test/support/courier-keys';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { connectionSwitches } from './connection-switches';

const COURIERS = ['mondapac-drive', 'uber-direct', 'zoom2u', 'doordash-drive', 'auspost'];
const register = { isOn: () => true };

const on = (markets: MarketRegistry, code: string) => {
  const market = testMarketContext(code, 'default');
  return [...connectionSwitches(switchesOfFile(markets), register)]
    .filter(([, isOn]) => isOn(market))
    .map(([service]) => service);
};

it('has a switch for every courier', () => {
  expect([
    ...connectionSwitches(new LiveCourierSwitches(new MarketRegistry(new Map())), register).keys(),
  ]).toEqual(['abn-lookup', ...COURIERS]);
});

it('says that every courier is off in Australia, as its file does', () => {
  const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
  expect(on(markets, 'AU')).toEqual(['abn-lookup']);
});

it.each(['AU', 'ZZ'])('follows the switch of the file in market %s', (code) => {
  expect(on(marketsWithDriveOn(), code)).toContain('mondapac-drive');
});
