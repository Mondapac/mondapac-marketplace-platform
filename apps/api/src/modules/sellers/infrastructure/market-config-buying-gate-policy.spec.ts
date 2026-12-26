import type { MarketContext } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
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
  const policyWith = (sellers: (own: MarketConfig['sellers']) => MarketConfig['sellers']) => {
    const own = configs.get(market.marketId)!;
    return new MarketConfigBuyingGatePolicy({
      get: () => ({ ...own, sellers: sellers(own.sellers) }),
    } as unknown as MarketRegistry);
  };
  const enforcedWith = (sellers: Parameters<typeof policyWith>[0]) =>
    policyWith(sellers).enforced(market);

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

  it('only warns about a later difference unless the configuration says close', async () => {
    const context = testCallContext(market, 'system');
    const shipped = new MarketConfigBuyingGatePolicy(new MarketRegistry(configs));
    expect(await shipped.differenceCloses(context)).toBe(false);
    const closes = (gate: object | undefined) =>
      policyWith((own) => ({ ...own!, taxRegistrationGate: gate as never })).differenceCloses(
        context,
      );
    expect(await closes({ enforced: true, difference: 'close' })).toBe(true);
    expect(await closes({ enforced: true })).toBe(false);
    expect(await closes(undefined)).toBe(false);
  });
});
