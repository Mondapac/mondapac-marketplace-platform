import {
  isDangerousGoodsClass,
  isStorageTemperature,
  STORAGE_TEMPERATURES,
} from '@mondapac/shared-kernel';
import type { DangerousGoodsClass, StorageTemperature } from '@mondapac/shared-kernel';

// The parcel of one seller order, worked out from the goods in it: what a fleet is asked to carry,
// so its price, its vehicle and its limits are those of the real goods. Pure integer arithmetic.
// What a product does not say is taken from the Market's defaults, never as "nothing": a missing
// weight or size never makes a parcel smaller than the Market's usual one.

/** What the catalog says about one line of the seller order; null: the product does not say. */
export interface DeliveryGoods {
  readonly quantity: number;
  /** The shipping weight of one item, in grams. */
  readonly weightGrams: number | null;
  /** The size of one packed item in millimetres; null unless all three are known. */
  readonly sizeMm: {
    readonly length: number;
    readonly width: number;
    readonly height: number;
  } | null;
  readonly temperature: StorageTemperature | null;
  readonly dangerousGoods: DangerousGoodsClass | null;
}

/** The parcel a fleet is asked about: priced at checkout, frozen on the order, and booked. */
export interface DeliveryParcel {
  readonly weightGrams: number;
  readonly heaviestItemGrams: number;
  readonly volumeLitres: number;
  readonly temperature: StorageTemperature;
  /** The classes of the goods a fleet may refuse, sorted, each once. */
  readonly classes: readonly string[];
  /** How many items, and what they cost: a fleet may limit both. */
  readonly itemCount: number;
  readonly declaredValueMinor: number;
}

export interface ParcelFallback {
  readonly weightGrams: number;
  readonly volumeLitres: number;
  readonly temperature: StorageTemperature;
}

/** The class the fleets' lists of refused goods use for all dangerous goods. */
export const HAZARDOUS_CLASS = 'hazardous-materials';

/** The heaviest and largest parcel the numbers can say; any fleet refuses it. */
export const MAX_PARCEL_GRAMS = 1_000_000;
export const MAX_PARCEL_LITRES = 100_000;
/** A side of an item is at most this long (catalog allows less). */
const MAX_SIDE_MM = 100_000;
const MAX_LINES = 200;
const CUBIC_MM_PER_LITRE = 1_000_000;

const within = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

/** The goods of a seller order from another module, checked; null when they are not well formed. */
export function parseDeliveryGoods(raw: unknown): readonly DeliveryGoods[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_LINES) return null;
  const goods: DeliveryGoods[] = [];
  for (const entry of raw as unknown[]) {
    if (typeof entry !== 'object' || entry === null) return null;
    const line = entry as Record<string, unknown>;
    const size = line.sizeMm as Record<string, unknown> | null;
    if (
      !within(line.quantity, 1, 10_000) ||
      !(line.weightGrams === null || within(line.weightGrams, 1, Number.MAX_SAFE_INTEGER)) ||
      !(line.temperature === null || isStorageTemperature(line.temperature)) ||
      !(line.dangerousGoods === null || isDangerousGoodsClass(line.dangerousGoods)) ||
      !(
        size === null ||
        (typeof size === 'object' &&
          within(size.length, 1, MAX_SIDE_MM) &&
          within(size.width, 1, MAX_SIDE_MM) &&
          within(size.height, 1, MAX_SIDE_MM))
      )
    ) {
      return null;
    }
    goods.push(entry as DeliveryGoods);
  }
  return goods;
}

/**
 * The parcel of the goods: the weights and volumes added up, the heaviest single item, the coldest
 * temperature any of them needs and every dangerous-goods class (with {@link HAZARDOUS_CLASS}).
 */
export function parcelOfGoods(
  goods: readonly DeliveryGoods[],
  fallback: ParcelFallback,
  order: Pick<DeliveryParcel, 'itemCount' | 'declaredValueMinor'>,
): DeliveryParcel {
  let weight = 0;
  let heaviest = 0;
  let volume = 0;
  let weightKnown = goods.length > 0;
  let volumeKnown = goods.length > 0;
  let coldest = -1;
  const classes = new Set<string>();
  for (const line of goods) {
    if (line.weightGrams === null) weightKnown = false;
    else {
      weight = Math.min(MAX_PARCEL_GRAMS, weight + line.weightGrams * line.quantity);
      heaviest = Math.max(heaviest, line.weightGrams);
    }
    if (line.sizeMm === null) volumeKnown = false;
    else {
      const { length, width, height } = line.sizeMm;
      const litres = (length * width * height * line.quantity) / CUBIC_MM_PER_LITRE;
      volume = Math.min(MAX_PARCEL_LITRES, volume + litres);
    }
    const needs = line.temperature ?? fallback.temperature;
    coldest = Math.max(coldest, STORAGE_TEMPERATURES.indexOf(needs));
    if (line.dangerousGoods !== null && line.dangerousGoods !== 'none') {
      classes.add(line.dangerousGoods).add(HAZARDOUS_CLASS);
    }
  }
  const litres = Math.max(1, Math.ceil(volume));
  return Object.freeze({
    weightGrams: weightKnown ? weight : Math.max(weight, fallback.weightGrams),
    heaviestItemGrams: Math.min(
      MAX_PARCEL_GRAMS,
      weightKnown ? heaviest : Math.max(heaviest, fallback.weightGrams),
    ),
    volumeLitres: volumeKnown ? litres : Math.max(litres, fallback.volumeLitres),
    temperature: STORAGE_TEMPERATURES[coldest] ?? fallback.temperature,
    classes: [...classes].sort(),
    itemCount: order.itemCount,
    declaredValueMinor: order.declaredValueMinor,
  });
}

/** Whether a stored parcel (null: a quote from before it was kept) is the same as this one. */
export const sameParcel = (a: DeliveryParcel | null, b: DeliveryParcel): boolean =>
  a !== null &&
  a.weightGrams === b.weightGrams &&
  a.heaviestItemGrams === b.heaviestItemGrams &&
  a.volumeLitres === b.volumeLitres &&
  a.temperature === b.temperature &&
  a.classes.join() === b.classes.join() &&
  a.itemCount === b.itemCount &&
  a.declaredValueMinor === b.declaredValueMinor;

/** A parcel as stored (JSON) read back; null when it is not one. */
export function parseStoredParcel(raw: unknown): DeliveryParcel | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const value = raw as Record<string, unknown>;
  const { weightGrams, heaviestItemGrams, volumeLitres, temperature, classes } = value;
  const { itemCount, declaredValueMinor } = value;
  return within(weightGrams, 1, MAX_PARCEL_GRAMS) &&
    within(heaviestItemGrams, 1, MAX_PARCEL_GRAMS) &&
    within(volumeLitres, 1, MAX_PARCEL_LITRES) &&
    isStorageTemperature(temperature) &&
    Array.isArray(classes) &&
    classes.every((name) => typeof name === 'string') &&
    within(itemCount, 1, Number.MAX_SAFE_INTEGER) &&
    within(declaredValueMinor, 0, Number.MAX_SAFE_INTEGER)
    ? {
        weightGrams,
        heaviestItemGrams,
        volumeLitres,
        temperature,
        classes,
        itemCount,
        declaredValueMinor,
      }
    : null;
}
