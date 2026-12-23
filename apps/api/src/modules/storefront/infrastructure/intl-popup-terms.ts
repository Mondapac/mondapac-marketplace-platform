import { minorUnitExponent } from '@mondapac/shared-kernel';
import type { CallContext, Money, Temporal } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import { marketIntlLocale } from '../../../platform/market-config/market-config';
import type { PopupOfferFacts } from '../application/ports/popup-offers';
import type { PopupTerms } from '../application/ports/popup-terms';

// The wording a buyer reads next to an offer, written from the offer itself so the popup can never
// say something the offer does not (ACL ss. 18 and 29; ACCC: the terms must be near the offer and
// legible). The site is English, so the text is English; the date is the Market's own calendar day.

function moneyText(locale: string, amount: Money): string {
  const exponent = minorUnitExponent(amount.currency);
  const major = Number(amount.amount) / 10 ** exponent;
  const whole = Number.isInteger(major);
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: amount.currency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: whole ? 0 : exponent,
    maximumFractionDigits: exponent,
  }).format(major);
}

/** "10% off", "$10 off" or, for a product on special, "From $4.50": the popup's big number. */
export function rewardText(locale: string, offer: PopupOfferFacts): string {
  if (offer.kind === 'price') {
    const price = moneyText(locale, offer.price);
    return offer.from ? `From ${price}` : price;
  }
  if (offer.reward.kind === 'fixed') return `${moneyText(locale, offer.reward.amount)} off`;
  const percent = offer.reward.bps / 100;
  return `${Number.isInteger(percent) ? percent : percent.toFixed(2).replace(/0+$/u, '')}% off`;
}

/** The last day the offer can be used, in the Market's time zone ("31 Dec 2026"). */
function lastDay(locale: string, endsAt: Temporal.Instant, timeZone: string): string {
  // The end is the first instant it no longer applies, so the last day is the moment before it.
  const last = new Date(endsAt.epochMilliseconds - 1);
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone,
  }).format(last);
}

/** The most characters of a product's name in the terms line (the site takes 300 in all). */
const PRODUCT_NAME_MAX = 120;

/** The product's name as plain text (the buyer site refuses a text with markup). */
function productText(name: string): string {
  const plain = [...name.replace(/[<>]/gu, ' ').replace(/\s+/gu, ' ').trim()];
  return plain.length > PRODUCT_NAME_MAX
    ? `${plain.slice(0, PRODUCT_NAME_MAX - 1).join('')}…`
    : plain.join('');
}

/**
 * The terms line. A discount: audience, minimum spend, cap, limits and the real end date, in that
 * order. A price: the product it is for, the price before, and the end date.
 */
export function termsLine(locale: string, offer: PopupOfferFacts): string {
  const parts: string[] = [];
  if (offer.kind === 'price') {
    parts.push(productText(offer.productName));
    if (offer.was !== null) parts.push(`Was ${moneyText(locale, offer.was)}`);
    if (!offer.taxInclusive) parts.push('Tax not included');
    if (offer.endsAt !== null) parts.push(`Ends ${lastDay(locale, offer.endsAt, offer.timeZone)}`);
    return `${parts.join(' · ')}.`;
  }
  if (offer.audience === 'first-order') parts.push('First order only');
  if (offer.audience === 'returning' && offer.returningMinDays !== null) {
    parts.push(`For customers with no order in ${offer.returningMinDays} days`);
  }
  if (offer.minSpend !== null) parts.push(`Min. spend ${moneyText(locale, offer.minSpend)}`);
  if (offer.cap !== null) parts.push(`Up to ${moneyText(locale, offer.cap)} off`);
  if (offer.limitedItems) parts.push('Selected products only');
  if (offer.limitedAreas) parts.push('Selected delivery areas only');
  if (offer.oncePerCustomer && offer.audience !== 'first-order') parts.push('One per customer');
  if (offer.endsAt !== null) parts.push(`Ends ${lastDay(locale, offer.endsAt, offer.timeZone)}`);
  return parts.length === 0 ? 'Full terms apply.' : `${parts.join(' · ')}.`;
}

/** {@link PopupTerms} with Intl: amounts and dates in the Market's own locale and time zone. */
export class IntlPopupTerms implements PopupTerms {
  constructor(private readonly markets: MarketRegistry) {}

  write(context: CallContext, offer: PopupOfferFacts) {
    const locale = marketIntlLocale(this.markets.get(context.market.marketId));
    return { offerText: rewardText(locale, offer), terms: termsLine(locale, offer) };
  }
}
