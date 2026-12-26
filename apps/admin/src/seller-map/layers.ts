// What the Sales and Coverage views paint on the map (design v3, section 6). Pure.

import type { KpiMoney } from '../dashboard/kpi-types.ts';
import { scaleAt } from './geo.ts';
import type { LngLat, MapCoverage, MapTotals } from './types.ts';

/** Four steps of sales from light to dark, nothing sold, and an amount that is not shown. */
export type SalesTone = 'sales-1' | 'sales-2' | 'sales-3' | 'sales-4' | 'sales-none' | 'unknown';
export type PaintTone = SalesTone | 'near' | 'between' | 'far';

const SALES_TONES = ['sales-1', 'sales-2', 'sales-3', 'sales-4'] as const;

/**
 * The width of a step in minor units: a round number (1, 2 or 5 and zeros) of which the largest
 * amount holds three at least, so that the darkest step is never empty. Null when nothing was sold.
 */
export function salesStep(amounts: readonly number[]): number | null {
  const most = Math.max(0, ...amounts);
  if (most <= 0) return null;
  const third = most / 3;
  const ten = 10 ** Math.floor(Math.log10(third));
  const round = [5, 2, 1].map((digit) => digit * ten).find((width) => width <= third) ?? ten;
  // Minor units are whole.
  return Math.max(1, round);
}

export function salesTone(amount: number | null, step: number | null): SalesTone {
  if (amount === null) return 'unknown';
  if (amount <= 0 || step === null) return 'sales-none';
  return SALES_TONES[Math.min(3, Math.floor(amount / step))]!;
}

/** The amount of a figure as a number to compare; null when it is merged, withheld or not read. */
export const amountOf = (
  money: { readonly status: string; readonly gmvWithTax: KpiMoney | null } | null,
): number | null => (money?.gmvWithTax == null ? null : Number(money.gmvWithTax.amountMinor));

/**
 * The amounts of a level, by the code of its place: what is painted, so what the steps are made of.
 * Of a service area only its postcodes, since a sum of a council would make them all look small.
 */
export function salesOf({ scope, rows, postcodes }: MapTotals): ReadonlyMap<string, number | null> {
  return new Map([
    ...(scope.level === 'area' && postcodes !== null ? [] : rows).flatMap(({ code, money }) =>
      code === null ? [] : [[code, amountOf(money)] as const],
    ),
    ...(postcodes ?? []).map(({ postcode, money }) => [postcode, amountOf(money)] as const),
  ]);
}

export const stepOf = (amounts: ReadonlyMap<string, number | null>): number | null =>
  salesStep([...amounts.values()].flatMap((amount) => (amount === null ? [] : [amount])));

export const bandsOf = ({ postcodes }: MapCoverage): ReadonlyMap<string, PaintTone> =>
  new Map(postcodes.map(({ postcode, band }) => [postcode, band]));

/** Around the Earth at the equator. */
const AROUND = { km: 40_030.23, mi: 24_873.63 } as const;

/** A distance on the ground, in pixels of a view, where `at` is. */
export function groundPixels(
  distance: number,
  unit: MapCoverage['distances']['unit'],
  [, lat]: LngLat,
  zoom: number,
): number {
  return ((distance / AROUND[unit]) * scaleAt(zoom)) / Math.cos((lat * Math.PI) / 180);
}

/** With more sellers than this the distance circles would cover the colours: only the dots show. */
export const MAX_RINGED = 12;
