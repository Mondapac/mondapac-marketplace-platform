import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import type { LegalTopicGate } from '../../../platform/market-config/legal-topics';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import { marketIntlLocale } from '../../../platform/market-config/market-config';
import type { QuietHours } from '../domain/marketing-mail-limits';
import type {
  AutomaticMailSettings,
  CartReminderSettings,
  MailSender,
  NotificationsPolicy,
  ReviewRequestSettings,
} from '../application/ports/notifications-policy';

/** The Market's notifications settings, read from its configuration. */
export class ConfigNotificationsPolicy implements NotificationsPolicy {
  /** Without `legalTopics` every topic is closed. */
  constructor(
    private readonly markets: MarketRegistry,
    private readonly legalTopics?: LegalTopicGate,
  ) {}

  defaultSupportEmail(market: MarketContext): string | null {
    return this.markets.get(market.marketId).notifications?.supportEmail ?? null;
  }

  mailSender(market: MarketContext): MailSender {
    const { fromAddress, fromName } = this.markets.get(market.marketId).identity.mail;
    return { address: fromAddress, name: fromName };
  }

  sampleTrackingHost(market: MarketContext): string | null {
    return this.markets.get(market.marketId).mailLayout?.trackingHosts?.[0] ?? null;
  }

  marketTimezone(market: MarketContext): string {
    return this.markets.get(market.marketId).timezone;
  }

  defaultLocale(market: MarketContext): string {
    return this.markets.get(market.marketId).defaultLocale;
  }

  formatLocale(market: MarketContext): string {
    return marketIntlLocale(this.markets.get(market.marketId));
  }

  customerOrderUrl(market: MarketContext, orderId: string): string | null {
    const page = this.markets.get(market.marketId).notifications?.customerOrderPage;
    return page === undefined ? null : `${page.replace(/\/+$/, '')}/${encodeURIComponent(orderId)}`;
  }

  sellerSignInPage(market: MarketContext): string | null {
    return this.markets.get(market.marketId).identity.links.targets.seller?.['sign-in'] ?? null;
  }

  unsubscribeUrls(market: MarketContext, token: string) {
    const settings = this.markets.get(market.marketId).notifications;
    const page = settings?.unsubscribePage;
    const oneClick = settings?.oneClickUnsubscribeUrl;
    if (page === undefined || oneClick === undefined) return null;
    const withToken = (url: string): string => {
      const built = new URL(url);
      built.searchParams.set('token', token);
      return built.toString();
    };
    return { page: withToken(page), oneClick: withToken(oneClick) };
  }

  marketingQuietHours(market: MarketContext): QuietHours | null {
    const settings = this.markets.get(market.marketId).notifications?.marketingMail;
    return settings === undefined ? null : { from: settings.quietFrom, until: settings.quietUntil };
  }

  async customerPushEnabled(context: CallContext): Promise<boolean> {
    return (await this.legalTopics?.isOpen(context, 'push-marketing')) === true;
  }

  pointsPage(market: MarketContext): string | null {
    return this.markets.get(market.marketId).notifications?.pointsPage ?? null;
  }

  cartReminders(market: MarketContext): CartReminderSettings | null {
    const settings = this.markets.get(market.marketId).notifications?.cartReminders;
    if (settings === undefined) return null;
    return {
      mode: settings.mode,
      cartPage: settings.cartPage,
      testAccountIds: settings.testAccountIds ?? [],
    };
  }

  reviewRequests(market: MarketContext): ReviewRequestSettings | null {
    const settings = this.markets.get(market.marketId).notifications?.reviewRequests;
    if (settings === undefined) return null;
    return {
      mode: settings.mode,
      reviewsPage: settings.reviewsPage,
      testAccountIds: settings.testAccountIds ?? [],
    };
  }

  automaticMails(market: MarketContext): AutomaticMailSettings | null {
    const settings = this.markets.get(market.marketId).notifications?.automaticMails;
    return settings === undefined
      ? null
      : { ...settings, testAccountIds: settings.testAccountIds ?? [] };
  }

  isMailTextEditingOn(market: MarketContext): boolean {
    return this.markets.get(market.marketId).notifications?.mailTexts?.editing ?? false;
  }
}
