import { numberFormat } from '@mondapac/ui/format';
import { languageTag } from '../i18n/locale.ts';

// The site's one way to write numbers: 1,234,567.50 in every language, by the rules the panels follow
// (docs/design/panel-languages.md). The same rules reach the numbers inside translated texts through
// next.config.ts, and money through ./money.ts, so a price, a count and a sentence never disagree.
// The Market's region stays out of the tag: the site writes "A$8", as in English.

/** A number in the request's language. A value with a sign is one island on a right-to-left page. */
export function formatNumber(
  value: number | bigint,
  locale: string,
  options: Intl.NumberFormatOptions = {},
): string {
  return numberFormat(languageTag(locale), options).format(value);
}

/** "12.5%" from basis points (1250), with at most two decimals. */
export function formatBps(bps: number, locale: string): string {
  return formatNumber(bps / 10_000, locale, { style: 'percent', maximumFractionDigits: 2 });
}
