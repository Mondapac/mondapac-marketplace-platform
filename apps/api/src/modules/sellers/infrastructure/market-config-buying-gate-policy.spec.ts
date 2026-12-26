import type { MarketContext } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import {
  loadMarketConfigs,
  type MarketConfig,
} from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { MarketConfigBuyingGatePolicy } from './market-config-buying-gate-policy';

const configs = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);

describe.each(['AU', 'ZZ'])('the switch of the buying gate in %s (ADR-0073 decision 3.4)', (id) => {
  const market: MarketContext = testMarketContext(id, 'default');
  const enforcedWith = (sellers: (own: MarketConfig['sellers']) => MarketConfig['sellers']) => {
    const own = configs.get(market.marketId)!;
    return new MarketConfigBuyingGatePolicy({
      get: () => ({ ...own, sellers: sellers(own.sellers) }),
    } as unknown as MarketRegistry).enforced(market);
  };

  it('is off in the shipped configuration', () => {
    expect(new MarketConfigBuyingGatePolicy(new MarketRegistry(configs)).enforced(market)).toBe(
      false,
    );
  });

  it('is on where the configuration says so or says nothing', () => {
    expect(enforcedWith((own) => ({ ...own!, taxRegistrationGate: { enforced: true } }))).toBe(
      true,
    );
    expect(enforcedWith((own) => ({ ...own!, taxRegistrationGate: undefined }))).toBe(true);
    expect(enforcedWith(() => undefined)).toBe(true);
  });
});
