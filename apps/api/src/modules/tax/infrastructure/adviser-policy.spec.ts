import { err, ok } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { SettingsFacade } from '../../settings';
import { ConfigAdviserPolicy } from './adviser-letters';

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(['AU', 'ZZ'])('what the adviser`s topics have switched on in %s', (code) => {
  it.each([
    ['is on', ok({ values: { gate: 'on', difference: 'warn' }, versionId: null }), true],
    ['is off', ok({ values: { gate: 'off', difference: 'close' }, versionId: null }), false],
    ['cannot be read', err({ code: 'access.unavailable' }), true],
    ['cannot be asked', null, true],
  ])('uses unregistered-sellers by the buying rule: it %s', async (_name, rule, used) => {
    const lawRule = jest.fn(() =>
      rule === null ? Promise.reject(new Error('down')) : Promise.resolve(rule),
    );
    const policy = new ConfigAdviserPolicy(markets, { lawRule } as unknown as Pick<
      SettingsFacade,
      'lawRule'
    >);
    const context = testCallContext(testMarketContext(code, 'default'), 'system');
    expect((await policy.switchedOn(context)).has('unregistered-sellers')).toBe(used);
    expect(lawRule).toHaveBeenCalledWith(context, 'buying-gate');
  });
});
