import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import { marketIntlLocale } from '../../../platform/market-config/market-config';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { IdentityFacade } from '../../identity';
import type {
  SellerMailPolicy,
  SellerOwnerContact,
} from '../application/ports/ai-access-notice.ports';

/**
 * {@link SellerOwnerContact} on `identity.contactEmailOf` (request R-4, as certification's): the
 * Seller Owner's sign-in address for the `system` caller. A refusal throws, so the delivery is
 * retried; the address is returned to one send and never logged.
 */
export class IdentitySellerOwnerContact implements SellerOwnerContact {
  constructor(private readonly identity: IdentityFacade) {}

  async emailOf(context: CallContext, sellerId: Id<'Seller'>): Promise<string | null> {
    const found = await this.identity.contactEmailOf(context, { kind: 'seller-owner', sellerId });
    if (!found.ok) throw new Error('ai-access-notice: the address could not be read');
    return found.value;
  }
}

/** {@link SellerMailPolicy} from the Market's configuration (no default Market). */
export class ConfigSellerMailPolicy implements SellerMailPolicy {
  constructor(private readonly markets: MarketRegistry) {}

  sender(market: MarketContext): { readonly address: string; readonly name: string } {
    const { fromAddress, fromName } = this.markets.get(market.marketId).identity.mail;
    return { address: fromAddress, name: fromName };
  }

  signInPage(market: MarketContext): string | null {
    return this.markets.get(market.marketId).identity.links.targets.seller?.['sign-in'] ?? null;
  }

  /** "25 December 2026 at 11:00 am AEST": the Market's own English, else plain English. */
  dateTime(market: MarketContext, instant: Temporal.Instant, timeZone: string): string {
    return new Intl.DateTimeFormat(this.#english(market), {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
      timeZone,
    }).format(new Date(instant.epochMilliseconds));
  }

  /** "Tuesday 29 December (AEST)". */
  day(market: MarketContext, instant: Temporal.Instant, timeZone: string): string {
    const locale = this.#english(market);
    const at = new Date(instant.epochMilliseconds);
    const day = new Intl.DateTimeFormat(locale, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      timeZone,
    }).format(at);
    const zone = new Intl.DateTimeFormat(locale, { timeZoneName: 'short', timeZone })
      .formatToParts(at)
      .find(({ type }) => type === 'timeZoneName')!.value;
    return `${day} (${zone})`;
  }

  #english(market: MarketContext): Intl.Locale | string {
    const locale = new Intl.Locale(marketIntlLocale(this.markets.get(market.marketId)));
    return locale.language === 'en' ? locale : 'en';
  }
}
