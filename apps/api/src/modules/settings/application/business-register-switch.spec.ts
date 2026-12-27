import type { MarketContext } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { LiveBusinessRegisterSwitch } from '../../../platform/market-config/business-register-switch';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { FollowedBusinessRegisterSwitch } from './business-register-switch';
import type { SettingsDependencies } from './settings-dependencies';

// The switch "Check ABNs automatically" as the servers follow it (Connections PR 2). In the fixtures
// AU starts off and ZZ starts on, so each case shows that one Market never moves the other.

const AU = testMarketContext('AU', 'default');
const ZZ = testMarketContext('ZZ', 'default');

describe('FollowedBusinessRegisterSwitch', () => {
  const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
  let stored: Map<string, string>;
  let failing: boolean;
  let warn: jest.Mock;
  let live: LiveBusinessRegisterSwitch;
  let followed: FollowedBusinessRegisterSwitch;
  const now = () => ({ AU: live.isOn(AU.marketId), ZZ: live.isOn(ZZ.marketId) });

  beforeEach(() => {
    stored = new Map();
    failing = false;
    warn = jest.fn();
    live = new LiveBusinessRegisterSwitch(markets);
    const settings = {
      find: (market: MarketContext, code: string) => {
        if (failing) return Promise.reject(new Error('down'));
        const value = stored.get(`${market.marketId}/${code}`);
        return Promise.resolve(value === undefined ? null : { code, value, version: 1 });
      },
    } as unknown as SettingsDependencies['settings'];
    followed = new FollowedBusinessRegisterSwitch(
      { unitOfWork: new FakeUnitOfWork(), settings },
      live,
      { all: () => [AU, ZZ] },
      { warn },
    );
  });
  afterEach(() => followed.onModuleDestroy());

  it('starts from the Market files: off unless the file says on', async () => {
    expect(now()).toEqual({ AU: false, ZZ: true });
    await followed.onModuleInit();
    expect(now()).toEqual({ AU: false, ZZ: true });
  });

  it('is what the admins stored, per Market', async () => {
    stored.set('AU/seller-register-lookup', 'on').set('ZZ/seller-register-lookup', 'off');
    await followed.onModuleInit();
    expect(now()).toEqual({ AU: true, ZZ: false });
    stored.set('AU/seller-register-lookup', 'off');
    await followed.follow(AU);
    expect(now()).toEqual({ AU: false, ZZ: false });
  });

  it('never lets a slower, older read win over a newer one', async () => {
    stored.set('AU/seller-register-lookup', 'on');
    const older = followed.follow(AU);
    stored.set('AU/seller-register-lookup', 'off');
    await Promise.all([followed.follow(AU), older]);
    expect(now().AU).toBe(false);
  });

  it('is off for a stored value it does not know', async () => {
    stored.set('ZZ/seller-register-lookup', 'yes');
    await followed.follow(ZZ);
    expect(now().ZZ).toBe(false);
  });

  it('keeps the last answer while the store cannot be read, and says so', async () => {
    stored.set('AU/seller-register-lookup', 'on');
    await followed.onModuleInit();
    failing = true;
    await followed.follow(AU);
    expect(now().AU).toBe(true);
    expect(warn).toHaveBeenCalledWith({ msg: 'settings.register-switch-kept', marketId: 'AU' });
  });

  it('has no answer of its own for a Market with no register', () => {
    const none = new LiveBusinessRegisterSwitch({
      get: () => ({ sellers: undefined }) as unknown as ReturnType<MarketRegistry['get']>,
    });
    expect(none.atStart(AU.marketId)).toBeNull();
    expect(none.isOn(AU.marketId)).toBe(false);
  });
});
