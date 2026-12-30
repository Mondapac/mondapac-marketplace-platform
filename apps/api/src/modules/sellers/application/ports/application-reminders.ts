import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { RemindersSent } from '../../domain/application-reminder';

/** An application that may be due for a reminder. */
export interface ReminderCandidate {
  readonly sellerId: Id<'Seller'>;
  readonly lastWorkAt: Temporal.Instant;
  readonly sent: RemindersSent | null;
}

/** `sellers.application_reminders` (data design 3.17), in the open unit of the caller. */
export interface ApplicationReminderStore {
  /**
   * Files that nobody ever submitted, last worked on in the span, with a reminder left and no stop, by
   * seller id.
   */
  candidates(
    market: MarketContext,
    span: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    after: Id<'Seller'> | null,
    limit: number,
  ): Promise<readonly ReminderCandidate[]>;
  sentOf(market: MarketContext, sellerId: Id<'Seller'>): Promise<RemindersSent | null>;
  /** Whether the seller ever submitted, whatever became of it. */
  everSubmitted(market: MarketContext, sellerId: Id<'Seller'>): Promise<boolean>;
  /**
   * Counts one more after `sent`; false when another run, an admin or the seller's stop was first. The
   * mail goes out only for a true.
   */
  count(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    sent: RemindersSent | null,
    now: Temporal.Instant,
  ): Promise<boolean>;
  /** The seller wants no more. False when there is nothing to stop: no such row, or stopped before. */
  stop(market: MarketContext, sellerId: Id<'Seller'>, now: Temporal.Instant): Promise<boolean>;
}

export const APPLICATION_REMINDER_STORE = Symbol('SELLERS_APPLICATION_REMINDER_STORE');

/** The token of the "Stop these reminders" link, made from the sellers stack secret; never stored. */
export interface ReminderStopTokens {
  tokenOf(market: MarketContext, sellerId: Id<'Seller'>): string;
  /** The seller a token was made for in this Market; null for anything else. */
  sellerOf(market: MarketContext, token: unknown): Id<'Seller'> | null;
}

export const REMINDER_STOP_TOKENS = Symbol('SELLERS_REMINDER_STOP_TOKENS');

export interface ApplicationReminderPolicy {
  /** The admin's switch for the automatic reminders; false when it cannot be read. System actor only. */
  automatic(context: CallContext): Promise<boolean>;
  /** Whether sellers can sign up now; false when that cannot be read. Outside a unit. */
  signUpOpen(context: CallContext): Promise<boolean>;
}

export const APPLICATION_REMINDER_POLICY = Symbol('SELLERS_APPLICATION_REMINDER_POLICY');
