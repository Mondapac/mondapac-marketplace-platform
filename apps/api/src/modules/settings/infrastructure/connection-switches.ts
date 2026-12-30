import type { MarketContext } from '@mondapac/shared-kernel';
import type { LiveBusinessRegisterSwitch } from '../../../platform/market-config/business-register-switch';
import {
  COURIER_CODES,
  type LiveCourierSwitches,
} from '../../../platform/market-config/courier-switches';

/**
 * Whether each service of the Connections page is switched on, on its own page. A courier's key never
 * switches the courier on.
 */
export const connectionSwitches = (
  couriers: Pick<LiveCourierSwitches, 'isOn'>,
  register: Pick<LiveBusinessRegisterSwitch, 'isOn'>,
): ReadonlyMap<string, (market: MarketContext) => boolean> =>
  new Map<string, (market: MarketContext) => boolean>([
    ['abn-lookup', ({ marketId }) => register.isOn(marketId)],
    ...COURIER_CODES.map(
      (courier) =>
        [courier, ({ marketId }: MarketContext) => couriers.isOn(marketId, courier)] as const,
    ),
  ]);
