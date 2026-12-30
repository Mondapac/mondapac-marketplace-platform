import { csvCell } from '@mondapac/platform-import';

/** An amount in a file that people calculate with: minor units and their ISO 4217 currency. */
export interface MoneyCell {
  readonly minor: bigint;
  readonly currency: string;
}
/** Null is an empty cell: not known, or nothing to say. It never becomes 0. */
export type FileCell = string | number | MoneyCell | null;

const digits = new Map<string, number>();

/** How many decimals the currency has (AUD 2, JPY 0). */
export function currencyDigits(currency: string): number {
  const known = digits.get(currency);
  if (known !== undefined) return known;
  const { maximumFractionDigits = 2 } = new Intl.NumberFormat('en', {
    style: 'currency',
    currency,
  }).resolvedOptions();
  digits.set(currency, maximumFractionDigits);
  return maximumFractionDigits;
}

/** The amount as a plain decimal, exact at any size: `-1234.05`, without a thousands separator. */
export function decimalOf({ minor, currency }: MoneyCell): string {
  const places = currencyDigits(currency);
  const text = (minor < 0n ? -minor : minor).toString().padStart(places + 1, '0');
  const whole = text.slice(0, text.length - places);
  const value = places === 0 ? whole : `${whole}.${text.slice(-places)}`;
  return minor < 0n ? `-${value}` : value;
}

/** One CSV line. Texts are guarded against formulas; an amount is a number, also below zero. */
export function fileCsvLine(cells: readonly FileCell[]): string {
  const line = cells.map((cell) =>
    typeof cell === 'object' && cell !== null ? decimalOf(cell) : csvCell(cell),
  );
  return `${line.join(',')}\r\n`;
}
