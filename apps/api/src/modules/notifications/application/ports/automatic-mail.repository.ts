import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  AutomaticMail,
  AutomaticMailTimes,
  AutomaticMailState,
  KeptAutomaticMail,
} from '../../domain/automatic-mail';

/** One message to one customer for one moment. */
export interface AutomaticMailKey {
  readonly message: AutomaticMail;
  readonly accountId: Id<'Account'>;
  readonly occasion: string;
}

/** The switch of one message; version 0 while no admin ever changed it. */
export interface AutomaticMailSwitch {
  readonly isOn: boolean;
  readonly version: number;
}

/** The times of one message with why they were changed last. */
export interface StoredAutomaticMailTimes extends AutomaticMailTimes {
  readonly reason: string;
}

/**
 * The automatic emails taken for sending (`notifications.automatic_mails`) and the switch of each
 * message (`notifications.automatic_mail_switches`), and when each one goes out
 * (`notifications.automatic_mail_times`, insert-only). Every method runs in the open unit of the
 * use case, through the Market-scoped client.
 */
export interface AutomaticMailRepository {
  /** The messages an admin switched on; a message without a row is off. */
  switchedOn(market: MarketContext): Promise<ReadonlySet<AutomaticMail>>;

  /** The switches that were ever changed. */
  switches(market: MarketContext): Promise<ReadonlyMap<AutomaticMail, AutomaticMailSwitch>>;

  /** Writes a switch over the version before it; false when another change came first. */
  writeSwitch(
    market: MarketContext,
    message: AutomaticMail,
    next: AutomaticMailSwitch,
    by: { readonly changedAt: Temporal.Instant; readonly changedBy: Id<'Account'> },
  ): Promise<boolean>;

  /** The times in force of each message whose times were ever changed. */
  times(market: MarketContext): Promise<ReadonlyMap<AutomaticMail, StoredAutomaticMailTimes>>;

  /** Adds the next times of a message; false when another change came first. */
  appendTimes(
    market: MarketContext,
    message: AutomaticMail,
    next: StoredAutomaticMailTimes,
    by: { readonly changedAt: Temporal.Instant; readonly changedBy: Id<'Account'> },
  ): Promise<boolean>;

  /** How many rows taken since then are in each state, by message. */
  countsSince(
    market: MarketContext,
    since: Temporal.Instant,
  ): Promise<ReadonlyMap<AutomaticMail, Readonly<Partial<Record<AutomaticMailState, number>>>>>;

  /** The rows kept of a message for these customers. */
  keptOf(
    market: MarketContext,
    message: AutomaticMail,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<Id<'Account'>, readonly KeptAutomaticMail[]>>;

  /** Inserts the row; false when it is there already. */
  insert(
    market: MarketContext,
    key: AutomaticMailKey,
    state: AutomaticMailState,
    at: Temporal.Instant,
  ): Promise<boolean>;

  /** Takes a row in state `weekly-limit` again; false when it is not in that state any more. */
  retry(market: MarketContext, key: AutomaticMailKey, at: Temporal.Instant): Promise<boolean>;

  /** Writes what became of a row in state `taken`. */
  settle(
    market: MarketContext,
    key: AutomaticMailKey,
    state: Exclude<AutomaticMailState, 'taken' | 'held-out'>,
  ): Promise<void>;

  /** Removes a row in state `taken` whose mail surely did not leave: it is due again. */
  release(market: MarketContext, key: AutomaticMailKey): Promise<void>;

  /** Deletes up to `limit` rows taken before `cutoff`, oldest first; answers how many. */
  purgeTakenBefore(market: MarketContext, cutoff: Temporal.Instant, limit: number): Promise<number>;
}

export const AUTOMATIC_MAIL_REPOSITORY = Symbol('AUTOMATIC_MAIL_REPOSITORY');
