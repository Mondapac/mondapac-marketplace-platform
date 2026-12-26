import type { FreeDeliveryView } from '../promotions-settings/types.ts';

/** What the Service areas page shows of the free-delivery settings, by area code. */
export interface AreaFreeDelivery {
  /** Buyers get it now: it is on and waits for nothing. */
  readonly active: boolean;
  /** Each seller has its own amount, so the areas' amounts are not used. */
  readonly perSeller: boolean;
  readonly currency: string;
  readonly defaultMinor: string;
  readonly own: Readonly<Record<string, string>>;
}

export const areaFreeDeliveryOf = (view: FreeDeliveryView): AreaFreeDelivery => ({
  active: view.enabled && view.waitingFor === null,
  perSeller: view.mode === 'PER_SELLER',
  currency: view.currency,
  defaultMinor: view.defaultMinor,
  own: Object.fromEntries(view.zones.map((zone) => [zone.zoneCode, zone.thresholdMinor])),
});
