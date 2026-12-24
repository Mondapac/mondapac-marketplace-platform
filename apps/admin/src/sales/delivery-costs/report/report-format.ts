import { kpiDayLabel, longDay } from '../../../dashboard/kpi-format.ts';
import { numberFormat } from '../../../shared/intl.ts';

/**
 * Minor units with a sign on both sides of zero ("+$293.00", "−$26.80"), with the minus
 * sign the list uses; a bad value is a dash.
 */
export function signedMinor(amount: string, currency: string, locale: string): string {
  if (!/^-?[0-9]{1,18}$/.test(amount)) return '-';
  try {
    const format = numberFormat(locale, {
      style: 'currency',
      currency,
      signDisplay: 'exceptZero',
    });
    const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
    return format.format(Number(amount) / 10 ** digits).replace('-', '\u2212');
  } catch {
    return '-';
  }
}

/** "24 Nov to 23 Dec"; one day alone; with the years when the range crosses one. */
export function rangeLabel(
  range: { readonly from: string; readonly to: string },
  locale: string,
  join: (from: string, to: string) => string,
): string {
  if (range.from === range.to) return kpiDayLabel(range.from, locale);
  const day = range.from.slice(0, 4) === range.to.slice(0, 4) ? kpiDayLabel : longDay;
  return join(day(range.from, locale), day(range.to, locale));
}

/** A short amount for a chart axis ("$300", "$1.2K"). */
export const axisMajor = (value: number, currency: string, locale: string): string =>
  numberFormat(locale, {
    style: 'currency',
    currency,
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(value);
