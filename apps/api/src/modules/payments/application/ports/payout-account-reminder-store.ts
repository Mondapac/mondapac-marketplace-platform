import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** One reminder an admin asked for; never an address or a word of the mail. */
export interface PayoutAccountReminder {
  readonly id: Id<'PayoutAccountReminder'>;
  readonly sellerId: Id<'Seller'>;
  /** The day in the Market's zone: one reminder per seller and day. */
  readonly sentOn: Temporal.PlainDate;
  readonly sentAt: Temporal.Instant;
  readonly sentBy: Id<'Account'>;
}

/** `payments.payout_account_reminders`, inside the caller's unit of work and Market. */
export interface PayoutAccountReminderStore {
  /** Stores the reminder; false when the seller has one for that day already. */
  insert(market: MarketContext, reminder: PayoutAccountReminder): Promise<boolean>;

  /** Which of these sellers (at most 100) were reminded on that day. */
  remindedOn(
    market: MarketContext,
    sellerIds: readonly string[],
    day: Temporal.PlainDate,
  ): Promise<ReadonlySet<string>>;
}

export const PAYOUT_ACCOUNT_REMINDER_STORE = Symbol('PAYOUT_ACCOUNT_REMINDER_STORE');
