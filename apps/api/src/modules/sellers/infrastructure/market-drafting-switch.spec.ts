import type { MarketId } from '@mondapac/shared-kernel';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { MarketDraftingSwitch } from './market-drafting-switch';

describe.each(['AU', 'ZZ'] as MarketId[])('drafting before approval in market %s', (marketId) => {
  const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

  it('is open, and closed by the stack', () => {
    expect(new MarketDraftingSwitch(markets, true).isOpenIn(marketId)).toBe(true);
    expect(new MarketDraftingSwitch(markets, false).isOpenIn(marketId)).toBe(false);
  });

  it.each([undefined, {}, { applicationRetention: { purge: false } }])(
    'is closed where nothing deletes what is left behind (%j)',
    (sellers) => {
      const market = { get: () => ({ sellers }) } as unknown as MarketRegistry;
      expect(new MarketDraftingSwitch(market, true).isOpenIn(marketId)).toBe(false);
    },
  );
});
