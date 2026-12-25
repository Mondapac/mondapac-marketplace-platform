import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  AutomaticMail,
  AutomaticMailState,
  KeptAutomaticMail,
} from '../../domain/automatic-mail';

/** One message to one customer for one moment. */
export interface AutomaticMailKey {
  readonly message: AutomaticMail;
  readonly accountId: Id<'Account'>;
  readonly occasion: string;
}

/**
 * The automatic emails taken for sending (`notifications.automatic_mails`) and the switch of each
 * message (`notifications.automatic_mail_switches`). Every method runs in the open unit of the
 * use case, through the Market-scoped client.
 */
export interface AutomaticMailRepository {
  /** The messages an admin switched on; a message without a row is off. */
  switchedOn(market: MarketContext): Promise<ReadonlySet<AutomaticMail>>;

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
