import { formatMoney as formatMinorUnits } from '@mondapac/ui/format';
import { languageTag } from '../i18n/locale.ts';

/**
 * Formats minor units as "A$1,234,567.50" in every language (./number.ts); the currency comes with
 * the amount. With `whole`, an amount without cents drops them ("A$10" for a filter label). On a
 * right-to-left page the amount is one left-to-right island (src/i18n/bidi.ts), also inside a
 * translated sentence.
 */
export function formatMoney(
  money: { amount: number; currency: string },
  locale: string,
  { whole = false }: { readonly whole?: boolean } = {},
): string {
  return formatMinorUnits(
    money,
    languageTag(locale),
    whole ? { trailingZeroDisplay: 'stripIfInteger' } : {},
  );
}
