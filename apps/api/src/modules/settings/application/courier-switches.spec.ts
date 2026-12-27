import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { MarketContext } from '@mondapac/shared-kernel';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { marketsWithDriveOn } from '../../../../test/support/courier-keys';
import {
  COURIER_CODES,
  LiveCourierSwitches,
} from '../../../platform/market-config/courier-switches';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import { COURIER_SWITCH_CODES, courierSwitchCode } from '../domain/definitions';
import {
  courierSwitchCodesOf,
  courierSwitchDefaultOf,
  FollowedCourierSwitches,
} from './courier-switches';
import type { SettingsDependencies } from './settings-dependencies';

// The couriers' switches as the servers follow them (Connections PR 6b).

const [AU, ZZ] = ['AU', 'ZZ'].map((code) => testMarketContext(code, 'default')) as [
  MarketContext,
  MarketContext,
];

describe('the switches of the couriers', () => {
  const markets = marketsWithDriveOn();
  let stored: Map<string, string>;
  let failing: boolean;
  let live: LiveCourierSwitches;
  let followed: FollowedCourierSwitches;
  const warn = jest.fn();
  const on = ({ marketId }: MarketContext) =>
    COURIER_CODES.filter((courier) => live.isOn(marketId, courier));

  beforeEach(() => {
    stored = new Map();
    failing = false;
    live = new LiveCourierSwitches(markets);
    const settings = {
      find: (market: MarketContext, code: string) => {
        if (failing) return Promise.reject(new Error('down'));
        const value = stored.get(`${market.marketId}/${code}`);
        return Promise.resolve(value === undefined ? null : { code, value, version: 1 });
      },
    } as unknown as SettingsDependencies['settings'];
    followed = new FollowedCourierSwitches(
      { unitOfWork: new FakeUnitOfWork(), settings },
      live,
      { all: () => [AU, ZZ] },
      { warn },
    );
  });
  afterEach(() => followed.onModuleDestroy());

  it('has one setting for each courier', () => {
    expect(COURIER_SWITCH_CODES).toEqual(COURIER_CODES.map(courierSwitchCode));
  });

  it('starts as the file says, then each follows what the admins stored in its Market', async () => {
    await followed.onModuleInit();
    expect(on(AU)).toContain('mondapac-drive');
    const zz = on(ZZ);
    stored.set('AU/courier-mondapac-drive', 'off').set('AU/courier-zoom2u', 'on');
    await followed.follow(AU);
    expect(on(AU)).toContain('zoom2u');
    expect(on(AU)).not.toContain('mondapac-drive');
    expect(on(ZZ)).toEqual(zz);
  });

  it('is off for a stored value it does not know, and keeps the last answer while it cannot read', async () => {
    stored.set('AU/courier-mondapac-drive', 'yes');
    await followed.follow(AU);
    expect(on(AU)).not.toContain('mondapac-drive');
    failing = true;
    stored.set('AU/courier-mondapac-drive', 'on');
    await followed.follow(AU);
    expect(on(AU)).not.toContain('mondapac-drive');
    expect(warn).toHaveBeenCalledWith({ msg: 'settings.courier-switches-kept', marketId: 'AU' });
  });

  it('is off until the switches were read once, whatever the file says', async () => {
    failing = true;
    await followed.onModuleInit();
    expect(on(AU)).toEqual([]);
    failing = false;
    await followed.follow(AU);
    expect(on(AU)).toContain('mondapac-drive');
  });

  it('has no switch for a courier without settings in the Market, whatever is stored', () => {
    const none = new LiveCourierSwitches({
      get: () => ({ shipping: {} }) as ReturnType<MarketRegistry['get']>,
    });
    none.publish(AU.marketId, new Map([['zoom2u', true]]));
    expect(none.isOn(AU.marketId, 'zoom2u')).toBe(false);
    expect(courierSwitchCodesOf(none, testCallContext(AU, 'anonymous'))).toEqual([]);
  });

  it('shows the value of the file until an admin changes it', () => {
    const defaultOf = courierSwitchDefaultOf(live, testCallContext(AU, 'anonymous'));
    expect(defaultOf('courier-mondapac-drive')).toBe('on');
    expect(defaultOf('courier-unknown')).toBe('off');
  });
});
