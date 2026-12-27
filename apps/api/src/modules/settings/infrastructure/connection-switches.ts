import type { MarketContext } from '@mondapac/shared-kernel';
import type { LiveBusinessRegisterSwitch } from '../../../platform/market-config/business-register-switch';
import type { MarketConfig } from '../../../platform/market-config/market-config';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';

type Shipping = NonNullable<MarketConfig['shipping']>;

/**
 * Whether each service of the Connections page is switched on, on its own page or in the Market's file.
 * A courier's key never switches the courier on.
 */
export function connectionSwitches(
  markets: Pick<MarketRegistry, 'get'>,
  register: Pick<LiveBusinessRegisterSwitch, 'isOn'>,
): ReadonlyMap<string, (market: MarketContext) => boolean> {
  const courier =
    (on: (shipping: Shipping) => boolean) =>
    ({ marketId }: MarketContext): boolean => {
      const { shipping } = markets.get(marketId);
      return shipping !== undefined && on(shipping);
    };
  return new Map<string, (market: MarketContext) => boolean>([
    ['abn-lookup', ({ marketId }) => register.isOn(marketId)],
    [
      'mondapac-drive',
      // Its section says it, unless its own fleet entry says off.
      courier(
        ({ realTimeCarrier, fleets }) =>
          realTimeCarrier?.enabled === true && fleets?.mondapac_drive?.enabled !== false,
      ),
    ],
    ['uber-direct', courier(({ uberDirect }) => uberDirect?.enabled === true)],
    ['zoom2u', courier(({ zoom2u }) => zoom2u?.enabled === true)],
    ['doordash-drive', courier(({ doordashDrive }) => doordashDrive?.enabled === true)],
    ['auspost', courier(({ auspost }) => auspost?.enabled === true)],
  ]);
}
