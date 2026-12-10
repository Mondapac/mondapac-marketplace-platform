/**
 * How goods must be carried (core group plan, phase 1 "Shipping and safety"): the storage
 * temperature of a product and its dangerous-goods class. One vocabulary for the whole platform:
 * `shipping` matches fleets by these temperatures (its `TEMPERATURES` is this list) and `catalog`
 * stores them on a product revision as structured fields, never as attribute codes. A new value
 * (for example `hot` for restaurants) is added here once, so both modules move together.
 */

/** The temperatures a product is stored and carried at. */
export const STORAGE_TEMPERATURES = ['ambient', 'chilled', 'frozen'] as const;
export type StorageTemperature = (typeof STORAGE_TEMPERATURES)[number];

export const isStorageTemperature = (value: unknown): value is StorageTemperature =>
  typeof value === 'string' && (STORAGE_TEMPERATURES as readonly string[]).includes(value);

/**
 * The dangerous-goods class of a product: `none` when it is not dangerous goods; `other` for a
 * class not listed yet. The class a fleet refuses is matched against this value (a later phase).
 */
export const DANGEROUS_GOODS_CLASSES = [
  'none',
  'lithium-batteries',
  'aerosol',
  'flammable',
  'corrosive',
  'other',
] as const;
export type DangerousGoodsClass = (typeof DANGEROUS_GOODS_CLASSES)[number];

export const isDangerousGoodsClass = (value: unknown): value is DangerousGoodsClass =>
  typeof value === 'string' && (DANGEROUS_GOODS_CLASSES as readonly string[]).includes(value);
