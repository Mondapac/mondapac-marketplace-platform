import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ConfigGuestSignUpForms } from './config-guest-sign-up-forms';

const configs = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);

describe('the switch of guest sign-up forms', () => {
  it('is off in every committed Market, written or not', () => {
    const forms = new ConfigGuestSignUpForms(new MarketRegistry(configs));
    for (const market of configs.keys()) expect(forms.enabledIn(market)).toBe(false);
  });

  it('is on only where the Market says so', () => {
    const [on, off] = [...configs.keys()];
    const changed = new Map(configs);
    changed.set(on!, { ...configs.get(on!)!, guestSignUpForms: { enabled: true } });
    changed.set(off!, { ...configs.get(off!)!, guestSignUpForms: undefined });
    const forms = new ConfigGuestSignUpForms(new MarketRegistry(changed));
    expect([on!, off!].map((market) => forms.enabledIn(market))).toEqual([true, false]);
  });
});
