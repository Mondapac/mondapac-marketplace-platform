import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import type { QuietHours } from '../../domain/marketing-mail-limits';

/** The sender of the Market's mail: from the Market configuration, never from input. */
export interface MailSender {
  readonly address: string;
  readonly name: string;
}

/** The Market settings notifications reads. */
export interface NotificationsPolicy {
  /** The support address from Market configuration; null when the Market has none. */
  defaultSupportEmail(market: MarketContext): string | null;

  /** The Market's mail sender (the same one identity's mail uses). */
  mailSender(market: MarketContext): MailSender;

  /** A delivery company whose tracking page a mail of the Market may link to, for examples; null: none. */
  sampleTrackingHost(market: MarketContext): string | null;

  /** The Market's time zone (an IANA id): what "business hours" of its admins' queues mean. */
  marketTimezone(market: MarketContext): string;

  /** The Market's default language (`en`): the language of product names asked for in a mail. */
  defaultLocale(market: MarketContext): string;

  /**
   * The tag an order mail is written and formatted with: the default language with the Market's
   * region (`en-AU`, ADR-0057 decision 3), so amounts read as the Market expects ("$15.00", not
   * "A$15.00"). A template is found by the tag's language part.
   */
  formatLocale(market: MarketContext): string;

  /**
   * The storefront URL of one order for the customer's confirmation mail: the configured page
   * plus the order id as one path segment. Null when the Market configures no such page. No
   * other data goes into the URL; the page needs sign-in.
   */
  customerOrderUrl(market: MarketContext, orderId: string): string | null;

  /** The seller panel's sign-in page a seller's mail links to; null when the Market has none. */
  sellerSignInPage(market: MarketContext): string | null;

  /**
   * The two unsubscribe URLs of a marketing mail for one token: the storefront page of the link
   * in the text, and the API's one-click URL of the `List-Unsubscribe` header. Null when the
   * Market configures either one not: then it sends no marketing mail.
   */
  unsubscribeUrls(
    market: MarketContext,
    token: string,
  ): { readonly page: string; readonly oneClick: string } | null;

  /**
   * The hours in which the Market sends no marketing mail, in its own time zone; null when it
   * configures none: then it sends no marketing mail at all.
   */
  marketingQuietHours(market: MarketContext): QuietHours | null;

  /**
   * Whether customers can turn marketing notifications on for their devices: the legal topic
   * `push-marketing`. Closed without an answer. Ask it outside a unit, it opens one of its own.
   */
  customerPushEnabled(context: CallContext): Promise<boolean>;

  /**
   * The storefront page where a buyer sees their points (sign-in needed): the link of the mail about
   * a change of the points program. Null when the Market configures none.
   */
  pointsPage(market: MarketContext): string | null;

  /** The Market's cart reminder settings; null when it configures none (no reminder). */
  cartReminders(market: MarketContext): CartReminderSettings | null;

  /** The Market's review request mail settings; null when it configures none (no mail). */
  reviewRequests(market: MarketContext): ReviewRequestSettings | null;

  /** The Market's automatic email settings; null when it configures none (no automatic email). */
  automaticMails(market: MarketContext): AutomaticMailSettings | null;

  /** Whether an admin may put an edited text of an email in force; off unless the Market says so. */
  isMailTextEditingOn(market: MarketContext): boolean;
}

/** The welcome, coupon-ending and win-back email settings of a Market (marketing plan PR 5.4). */
export interface AutomaticMailSettings {
  /** `test`: only the accounts in `testAccountIds` get a mail. */
  readonly mode: 'off' | 'test' | 'live';
  /** The storefront page the welcome and win-back emails link to. */
  readonly shopPage: string;
  /** The storefront page of the customer's coupons (sign-in needed). */
  readonly rewardsPage: string;
  /** The share of the customers who get none, to compare with (`live` only), in basis points. */
  readonly holdOutBps: number;
  readonly testAccountIds: readonly string[];
}

/** The "How was your order?" email settings of a Market (reviews v2 phase 5). */
export interface ReviewRequestSettings {
  /** `test`: only the accounts in `testAccountIds` are recorded and mailed. */
  readonly mode: 'off' | 'test' | 'live';
  /** The storefront page where the buyer reviews their orders (My reviews). */
  readonly reviewsPage: string;
  readonly testAccountIds: readonly string[];
}

/** The abandoned-cart email settings of a Market (personalization 1c). */
export interface CartReminderSettings {
  /** `test`: only the accounts in `testAccountIds` get the mail. */
  readonly mode: 'off' | 'test' | 'live';
  /** The storefront cart page the mail links to. */
  readonly cartPage: string;
  readonly testAccountIds: readonly string[];
}

export const NOTIFICATIONS_POLICY = Symbol('NOTIFICATIONS_POLICY');
