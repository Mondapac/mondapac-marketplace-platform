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

/** "10% off" or "$10 off": the big number of the popup, from the offer. */
export function rewardText(locale: string, offer: PopupOfferFacts): string {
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

/** The terms line: audience, minimum spend, cap, limits and the real end date, in that order. */
export function termsLine(locale: string, offer: PopupOfferFacts): string {
  const parts: string[] = [];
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
