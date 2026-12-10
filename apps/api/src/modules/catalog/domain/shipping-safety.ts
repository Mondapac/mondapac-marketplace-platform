import { DANGEROUS_GOODS_CLASSES, STORAGE_TEMPERATURES } from '@mondapac/shared-kernel';
import type { DangerousGoodsClass, StorageTemperature } from '@mondapac/shared-kernel';

/**
 * Shipping and safety fields of a product (core group plan, phase 1): the storage temperature
 * (required at submit) and the dangerous-goods class (recommended). Structured product fields with
 * the kernel's codes, never attribute values. This file reads them from a file cell.
 */

/** The English names of the codes, as the import template and the panels show them. */
export const STORAGE_TEMPERATURE_NAMES: Readonly<Record<StorageTemperature, string>> = {
  ambient: 'Ambient',
  chilled: 'Chilled',
  frozen: 'Frozen',
};

export const DANGEROUS_GOODS_NAMES: Readonly<Record<DangerousGoodsClass, string>> = {
  none: 'None',
  'lithium-batteries': 'Lithium batteries',
  aerosol: 'Aerosol',
  flammable: 'Flammable',
  corrosive: 'Corrosive',
  other: 'Other',
};

/** Case, accents, spaces, `-` and `_` do not matter: `Lithium batteries` is `lithium-batteries`. */
const fold = (value: string): string =>
  value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ')
    .trim();

function codeOfCell<T extends string>(
  cell: string,
  codes: readonly T[],
  names: Readonly<Record<T, string>>,
): T | null {
  const wanted = fold(cell);
  return codes.find((code) => fold(code) === wanted || fold(names[code]) === wanted) ?? null;
}

/** The temperature a cell names (code or English name), or null when it names none. */
export function storageTemperatureOfCell(cell: string): StorageTemperature | null {
  return codeOfCell(cell, STORAGE_TEMPERATURES, STORAGE_TEMPERATURE_NAMES);
}

/** The dangerous-goods class a cell names (code or English name), or null when it names none. */
export function dangerousGoodsOfCell(cell: string): DangerousGoodsClass | null {
  return codeOfCell(cell, DANGEROUS_GOODS_CLASSES, DANGEROUS_GOODS_NAMES);
}
