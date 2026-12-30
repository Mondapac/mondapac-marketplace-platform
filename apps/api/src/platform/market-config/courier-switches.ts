import type { MarketId } from '@mondapac/shared-kernel';
import type { MarketConfig } from './market-config';
import type { MarketRegistry } from './market-registry';

type Shipping = NonNullable<MarketConfig['shipping']>;

/**
 * Each courier an admin switches, by its code on the Connections page: its fleet code and what the
 * Market file says about it. Undefined: the Market has no settings of it, so there is nothing to switch.
 */
const COURIERS = {
  // Its section says it, unless its own fleet entry says off.
  'mondapac-drive': {
    fleet: 'mondapac_drive',
    inFile: ({ realTimeCarrier, fleets }: Shipping) =>
      realTimeCarrier && realTimeCarrier.enabled && fleets?.mondapac_drive?.enabled !== false,
  },
  'uber-direct': { fleet: 'uber_direct', inFile: (s: Shipping) => s.uberDirect?.enabled },
  zoom2u: { fleet: 'zoom2u', inFile: (s: Shipping) => s.zoom2u?.enabled },
  'doordash-drive': { fleet: 'doordash_drive', inFile: (s: Shipping) => s.doordashDrive?.enabled },
  auspost: { fleet: 'auspost', inFile: (s: Shipping) => s.auspost?.enabled },
} as const;

export type CourierCode = keyof typeof COURIERS;
export const COURIER_CODES = Object.freeze(Object.keys(COURIERS)) as readonly CourierCode[];

/** The courier of a fleet code; undefined for a fleet no admin switches (the test fleet). */
export const courierOfFleet = (fleet: string): CourierCode | undefined =>
  COURIER_CODES.find((code) => COURIERS[code].fleet === fleet);

/**
 * Whether each courier takes new orders in a Market, as this server holds it in memory. `settings`
 * owns the admin's switches and publishes them here; `shipping` asks on every request, inside and
 * outside a unit of work, so the answer is synchronous. Until the switches of a Market were read once,
 * every courier is off there; while no admin ever set one, the `enabled` of the Market file counts.
 */
export class LiveCourierSwitches {
  readonly #published = new Map<MarketId, ReadonlyMap<CourierCode, boolean>>();

  constructor(private readonly markets: Pick<MarketRegistry, 'get'>) {}

  isOn(marketId: MarketId, courier: CourierCode): boolean {
    const read = this.#published.get(marketId);
    const atStart = this.atStart(marketId, courier);
    return read !== undefined && atStart !== null && (read.get(courier) ?? atStart);
  }

  /** Whether the switches of the Market were read at least once; before that `isOn` says nothing. */
  isRead(marketId: MarketId): boolean {
    return this.#published.has(marketId);
  }

  /** The Market file's own value; null where the Market has no settings of the courier. */
  atStart(marketId: MarketId, courier: CourierCode): boolean | null {
    const { shipping } = this.markets.get(marketId);
    return (shipping && COURIERS[courier].inFile(shipping)) ?? null;
  }

  /** The couriers a Market has settings of. */
  couriersOf(marketId: MarketId): readonly CourierCode[] {
    return COURIER_CODES.filter((courier) => this.atStart(marketId, courier) !== null);
  }

  publish(marketId: MarketId, on: ReadonlyMap<CourierCode, boolean>): void {
    this.#published.set(marketId, on);
  }
}
