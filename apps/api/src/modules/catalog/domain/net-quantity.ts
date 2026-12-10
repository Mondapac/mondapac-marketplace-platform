import { isNetQuantityAmount } from '@mondapac/shared-kernel';
import type { NetQuantity, NetQuantityUnit } from '@mondapac/shared-kernel';

/**
 * Net quantity of a variant (core group plan, phase 2): how much product the pack holds, a number
 * and a unit from the kernel's list. A structured variant field beside the GTIN and the shipping
 * weight, never an attribute value (`pack-size` stays a free label). This file reads it from a file
 * cell; the freeze checks a draft's value with the kernel's `netQuantityOf`.
 */

/** The unit names a cell may use, folded to lower case, to the kernel's code. */
const UNIT_NAMES: Readonly<Record<string, NetQuantityUnit>> = {
  g: 'g',
  gram: 'g',
  grams: 'g',
  kg: 'kg',
  kilogram: 'kg',
  kilograms: 'kg',
  ml: 'ml',
  millilitre: 'ml',
  millilitres: 'ml',
  milliliter: 'ml',
  milliliters: 'ml',
  l: 'l',
  litre: 'l',
  litres: 'l',
  liter: 'l',
  liters: 'l',
  each: 'each',
  ea: 'each',
};

/** A number, then a unit, spaces between optional: `500 g`, `1.5L`, `6 each`. */
const CELL = /^(\d{1,7}(?:\.\d{1,3})?)\s*([a-z]+)$/;

/**
 * The net quantity a cell names (`500 g`, `1.5 L`, `0.25kg`, `6 each`), or null when it names none:
 * an unknown unit, more than three decimal places, zero, more than 1,000,000, or a part of an item
 * (`1.5 each`). Case and the space before the unit do not matter.
 */
export function netQuantityOfCell(cell: string): NetQuantity | null {
  const match = CELL.exec(cell.normalize('NFKC').trim().toLowerCase());
  if (match === null) return null;
  const unit = UNIT_NAMES[match[2] ?? ''];
  const amount = Number(match[1]);
  if (unit === undefined || !isNetQuantityAmount(amount, unit)) return null;
  return { amount, unit };
}
