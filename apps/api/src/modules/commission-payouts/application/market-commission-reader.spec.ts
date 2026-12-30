import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { Temporal } from '@mondapac/shared-kernel';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ConfigCommissionPolicy } from '../infrastructure/config-commission-policy';
import { MarketCommissionReader } from './market-commission-reader';
import { MemoryMarketCommission } from '../../../../test/support/commission-payouts-fakes';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('market commission reader in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const config = markets.get(market.marketId).commissionPayouts!;
  const policy = new ConfigCommissionPolicy(markets, new FakeTaxTopics());

  it('answers the Market file while nothing was changed', async () => {
    const read = await new MarketCommissionReader(policy, new MemoryMarketCommission()).read(
      market,
    );
    expect(read).toEqual({
      generalRate: [{ startsAt: null, value: config.defaultRateBps }],
      exclusiveRule: [{ startsAt: null, value: policy.firstValues(market)!.exclusiveRule }],
    });
  });

  it('never reads the file again for a setting with a version, and still does for the other', async () => {
    const stored = new MemoryMarketCommission();
    const generalRate = [
      { startsAt: null, value: 1 },
      { startsAt: Temporal.Instant.from('2027-04-01T00:00:00Z'), value: 2 },
    ];
    stored.stored = { generalRate, exclusiveRule: [] };
    const read = await new MarketCommissionReader(policy, stored).read(market);
    expect(read?.generalRate).toEqual(generalRate);
    expect(read?.exclusiveRule).toEqual([
      { startsAt: null, value: policy.firstValues(market)!.exclusiveRule },
    ]);
  });

  it('answers nothing in a Market without commission, and hides no failed read', async () => {
    const headless = new MemoryMarketCommission();
    const past = Temporal.Instant.from('2020-01-01T00:00:00Z');
    headless.stored = { generalRate: [{ startsAt: past, value: 2 }], exclusiveRule: [] };
    await expect(new MarketCommissionReader(policy, headless).read(market)).rejects.toThrow(
      'commission-payouts.market-commission-invalid',
    );
    const none = { settings: () => null, firstValues: () => null };
    expect(
      await new MarketCommissionReader(none, new MemoryMarketCommission()).read(market),
    ).toBeNull();
    const failing = () => Promise.reject(new Error('damaged'));
    const down = new MarketCommissionReader(policy, {
      versions: failing,
      disputeLeadDays: failing,
      categoryDifferences: failing,
    });
    await expect(down.read(market)).rejects.toThrow('damaged');
    await expect(down.disputeLeadDays(market)).rejects.toThrow('damaged');
    await expect(down.differences(market)).rejects.toThrow('damaged');
  });

  it('reads the lead days of disputes alone, by the same rules', async () => {
    const stored = new MemoryMarketCommission();
    const reader = new MarketCommissionReader(policy, stored);
    const first = policy.firstValues(market)!.disputeLeadDays;
    expect(await reader.disputeLeadDays(market)).toEqual([{ startsAt: null, value: first }]);
    const later = { startsAt: Temporal.Instant.from('2027-04-01T00:00:00Z'), value: 7 };
    stored.leadDays = [{ startsAt: null, value: 5 }, later];
    expect(await reader.disputeLeadDays(market)).toEqual(stored.leadDays);
    stored.leadDays = [later];
    await expect(reader.disputeLeadDays(market)).rejects.toThrow(
      'commission-payouts.market-commission-invalid',
    );
    const none = { settings: () => null, firstValues: () => null };
    expect(await new MarketCommissionReader(none, stored).disputeLeadDays(market)).toBeNull();
  });
});
