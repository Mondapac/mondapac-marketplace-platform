import type { MarketConfig } from './market-config';

// Fleets per ServiceArea (ADR-0060 phase 5; design admin/service-areas-editor v2, card Q4): which
// city fleets serve an area is chosen on the admin area page and kept in the ServiceArea store.
// Only those area lists move there; whether a fleet is on, its contract, limits, modes and
// credentials stay in config/markets/<MARKET>.json, read by `shipping`. This file names the city
// fleets a Market configures (the area form's choices and the one-time seed) and answers the
// stored lists as a coverage. Fleet codes are plain strings here: `shipping` owns the fleet list.

/**
 * A city fleet the Market configures: one that is tested against the areas a trip falls in. A
 * fleet limited to trips outside every city area (`outsideCityAreasOnly`, Australia Post) is not a
 * city fleet and is never listed.
 */
export interface CityFleet {
  /** The `shipping` fleet code (`mondapac_drive`, `uber_direct`, ...). */
  readonly code: string;
  /** What the admin sees: the configured display name, else the fleet's own name. */
  readonly displayName: string;
  /** False while the fleet is switched off: shown greyed, never booked. */
  readonly enabled: boolean;
  /** The areas configuration lists for the fleet: the seed of the store, nothing more. */
  readonly configuredAreas: readonly string[];
}

/** The fleets' own names, when the Market names none (as `shipping` shows them). */
const DEFAULT_NAMES: Readonly<Record<string, string>> = {
  mondapac_drive: 'Mondapac Drive',
  uber_direct: 'Uber Direct',
  zoom2u: 'Zoom2u',
  doordash_drive: 'DoorDash Drive',
  auspost: 'Australia Post',
  fake_test: 'Test Fleet',
};

/** The order the area form lists the fleets in. */
const ORDER = [
  'mondapac_drive',
  'uber_direct',
  'zoom2u',
  'doordash_drive',
  'auspost',
  'fake_test',
] as const;

type Shipping = NonNullable<MarketConfig['shipping']>;

interface Declared {
  readonly enabled: boolean;
  readonly displayName?: string | undefined;
  readonly outsideCityAreasOnly: boolean;
  readonly serviceAreas: readonly string[];
}

/**
 * What configuration declares for one fleet, read the way `shipping` reads it: Mondapac Drive from
 * its `shipping.fleets` entry, else the legacy `realTimeCarrier`; the external fleets from their
 * own sections; the test fleet from its `shipping.fleets` entry. Undefined: not configured.
 */
function declared(shipping: Shipping, code: (typeof ORDER)[number]): Declared | undefined {
  switch (code) {
    case 'mondapac_drive': {
      const entry = shipping.fleets?.mondapac_drive;
      if (entry !== undefined) return entry;
      const legacy = shipping.realTimeCarrier;
      return legacy === undefined
        ? undefined
        : {
            enabled: legacy.enabled,
            displayName: legacy.displayName,
            outsideCityAreasOnly: false,
            serviceAreas: legacy.serviceAreas,
          };
    }
    case 'uber_direct':
      return shipping.uberDirect && { ...shipping.uberDirect, outsideCityAreasOnly: false };
    case 'zoom2u':
      return shipping.zoom2u && { ...shipping.zoom2u, outsideCityAreasOnly: false };
    case 'doordash_drive':
      return shipping.doordashDrive && { ...shipping.doordashDrive, outsideCityAreasOnly: false };
    case 'auspost':
      return shipping.auspost;
    case 'fake_test':
      return shipping.fleets?.fake_test;
  }
}

/** The city fleets the Market configures, in the form's order. None without a `shipping` section. */
export function cityFleetsOf(
  config: MarketConfig,
  /** The admin's switch of a fleet now; without it what configuration starts with. */
  isOn: (fleet: string, atStart: boolean) => boolean = (_, atStart) => atStart,
): readonly CityFleet[] {
  const shipping = config.shipping;
  if (shipping === undefined) return [];
  const fleets: CityFleet[] = [];
  for (const code of ORDER) {
    const fleet = declared(shipping, code);
    if (fleet === undefined || fleet.outsideCityAreasOnly) continue;
    fleets.push(
      Object.freeze({
        code,
        displayName: fleet.displayName ?? DEFAULT_NAMES[code] ?? code,
        enabled: isOn(code, fleet.enabled),
        configuredAreas: Object.freeze([...fleet.serviceAreas]),
      }),
    );
  }
  return Object.freeze(fleets);
}

/**
 * The seed of the store's fleet lists (ADR-0060 decision 1, phase 5): for each area code, the city
 * fleets whose configured list names it, in the form's order.
 */
export function configuredFleetsByArea(
  config: MarketConfig,
): ReadonlyMap<string, readonly string[]> {
  const byArea = new Map<string, string[]>();
  for (const fleet of cityFleetsOf(config)) {
    for (const area of fleet.configuredAreas) {
      const list = byArea.get(area) ?? [];
      list.push(fleet.code);
      byArea.set(area, list);
    }
  }
  return byArea;
}

/**
 * Which fleets serve which areas of one Market, as stored (archived areas left out). A fleet
 * serves a trip only when it serves the area of both ends (`shipping`).
 */
export class ServiceAreaFleetCoverage {
  readonly #byFleet = new Map<string, string[]>();

  constructor(private readonly byArea: ReadonlyMap<string, readonly string[]>) {
    for (const [area, fleets] of byArea) {
      for (const fleet of fleets) {
        const list = this.#byFleet.get(fleet) ?? [];
        list.push(area);
        this.#byFleet.set(fleet, list);
      }
    }
  }

  /** The areas a fleet serves; empty when none. */
  areasOf(fleet: string): readonly string[] {
    return this.#byFleet.get(fleet) ?? [];
  }

  /** The fleets that serve an area; empty when none. */
  fleetsOf(area: string): readonly string[] {
    return this.byArea.get(area) ?? [];
  }
}
