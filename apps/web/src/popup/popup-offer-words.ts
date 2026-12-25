import type { useTranslations } from 'next-intl';
import { formatMoney } from '../format/money.ts';
import { isolate, ltr } from '../i18n/bidi.ts';
import { DEFAULT_LOCALE, dateLocale, intlLocale, languageTag } from '../i18n/locale.ts';
import { isObject } from '../storefront/checks.ts';
import { offerLineOf } from '../storefront/slider-source.ts';
import { plainText } from '../storefront/slides.ts';
import type { SlideOfferLine } from '../storefront/types.ts';

// The big number and the terms line of a popup's offer in the language of the page (popup upgrade
// PR 4.3). The API writes both in English; for another language they are written here from the same
// facts, in the same order and with the same conditions. An English page keeps the API's own text.

export interface PopupOfferWords {
  readonly offerText: string;
  readonly terms: string;
}
/** Words an answer's raw `offer`; null keeps the API's English text. */
export type WordOffer = (offer: unknown) => PopupOfferWords | null;

type Words = ReturnType<typeof useTranslations<'popup'>>;

/** The conditions of a discount, in the order of the API's terms line. */
function conditionsOf(
  line: Extract<SlideOfferLine, { kind: 'reward' }>,
  t: Words,
  money: (value: { amount: number; currency: string }) => string,
): string[] {
  const parts: string[] = [];
  if (line.audience === 'first-order') parts.push(t('offer-first-order'));
  if (line.audience === 'returning' && line.returningMinDays !== null) {
    parts.push(t('offer-returning', { days: line.returningMinDays }));
  }
  if (line.minSpend !== null) parts.push(t('offer-min', { amount: money(line.minSpend) }));
  if (line.cap !== null) parts.push(t('offer-cap', { amount: money(line.cap) }));
  if (line.limitedItems) parts.push(t('offer-items'));
  if (line.limitedAreas) parts.push(t('offer-areas'));
  if (line.oncePerCustomer && line.audience !== 'first-order') parts.push(t('offer-once'));
  return parts;
}

/**
 * The wording of the page's language. Facts that fail a check, or a price without its tax (whose
 * "Tax not included" only the API's text carries), keep the English text: an offer is never shown
 * with fewer terms than the API gave it.
 */
export function wordOfferIn(locale: string, t: Words): WordOffer {
  if (languageTag(locale) === DEFAULT_LOCALE) return () => null;
  const money = (value: { amount: number; currency: string }) =>
    formatMoney(value, locale, { whole: true });
  return (raw) => {
    const line = offerLineOf(raw);
    if (line === undefined || !isObject(raw)) return null;
    const parts: string[] = [];
    let offerText: string;
    if (line.kind === 'price') {
      const product = plainText(raw.productName, 200);
      if (product === undefined) return null;
      offerText = line.from ? t('offer-from', { price: money(line.price) }) : money(line.price);
      parts.push(isolate(product, locale));
      if (line.was !== null) parts.push(t('offer-was', { price: money(line.was) }));
    } else {
      offerText =
        line.reward.kind === 'percent'
          ? t('offer-percent', {
              percent: ltr(
                new Intl.NumberFormat(intlLocale(locale), {
                  style: 'percent',
                  maximumFractionDigits: 2,
                }).format(line.reward.bps / 10_000),
                locale,
              ),
            })
          : t('offer-fixed', { amount: money(line.reward.amount) });
      parts.push(...conditionsOf(line, t, money));
    }
    if (line.endsAt !== null) {
      // The end is the first moment it no longer applies: the last day is the one just before it.
      const last = new Date(Date.parse(line.endsAt) - 1);
      const date = new Intl.DateTimeFormat(dateLocale(locale), {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: line.timeZone,
      }).format(last);
      parts.push(t('offer-ends', { date }));
    }
    return { offerText, terms: parts.length === 0 ? t('offer-terms') : `${parts.join(' · ')}.` };
  };
}
