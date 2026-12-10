/**
 * The net quantity of one variant (core group plan, phase 2): how much product the pack holds, as a
 * number and a unit (`500 g`, `1.5 L`, `6 each`). It is the base for a unit price (per 100 g, per kg,
 * per L) that a later phase shows once a lawyer has checked the Unit Pricing Code; until then it is
 * product data only. One vocabulary for the platform, so the panels, the imports and a later
 * pricing or storefront reader agree on the units. `pack-size` stays a free label attribute.
 */

/** The units a net quantity is given in; `l` is litres (shown as `L`), `each` a count of items. */
export const NET_QUANTITY_UNITS = ['g', 'kg', 'ml', 'l', 'each'] as const;
export type NetQuantityUnit = (typeof NET_QUANTITY_UNITS)[number];

export const isNetQuantityUnit = (value: unknown): value is NetQuantityUnit =>
  typeof value === 'string' && (NET_QUANTITY_UNITS as readonly string[]).includes(value);

export interface NetQuantity {
  /** Greater than 0, at most {@link NET_QUANTITY_AMOUNT_MAX}, at most three decimal places. */
  readonly amount: number;
  readonly unit: NetQuantityUnit;
}

/** The largest amount in any unit (a tonne in kg, a thousand litres in L, a million items). */
export const NET_QUANTITY_AMOUNT_MAX = 1_000_000;
/** Decimal places an amount may carry (`0.125 kg`); `each` is a whole number. */
export const NET_QUANTITY_DECIMALS = 3;

const AMOUNT_TEXT = /^(0|[1-9]\d{0,6})(\.\d{1,3})?$/;

/** True when `amount` is a valid amount for `unit`: in range, at most three places, whole for `each`. */
export function isNetQuantityAmount(amount: unknown, unit: NetQuantityUnit): amount is number {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return false;
  if (amount <= 0 || amount > NET_QUANTITY_AMOUNT_MAX) return false;
  if (unit === 'each' && !Number.isInteger(amount)) return false;
  return AMOUNT_TEXT.test(String(amount));
}

/** The value as a {@link NetQuantity}, or null when it is not one (shape, unit or amount). */
export function netQuantityOf(value: unknown): NetQuantity | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((key) => key !== 'amount' && key !== 'unit')) return null;
  const unit = record['unit'];
  const amount = record['amount'];
  if (!isNetQuantityUnit(unit) || !isNetQuantityAmount(amount, unit)) return null;
  return { amount, unit };
}
