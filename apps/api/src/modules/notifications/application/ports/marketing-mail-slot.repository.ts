import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { MarketingMailSlots } from '../../domain/marketing-mail-limits';

/** The stored slots with the version a change must name. */
export interface StoredMarketingMailSlots extends MarketingMailSlots {
  readonly version: number;
}

/**
 * The last two marketing mails of each customer (`notifications.marketing_mail_slots`). Every
 * method runs in the open unit, through the Market-scoped client. A write names the version it
 * read and answers false when another writer was first, so two jobs never take the same slot.
 */
export interface MarketingMailSlotRepository {
  find(market: MarketContext, accountId: Id<'Account'>): Promise<StoredMarketingMailSlots | null>;

  /** Inserts the customer's first row; false when one exists. */
  insert(
    market: MarketContext,
    accountId: Id<'Account'>,
    slots: MarketingMailSlots,
  ): Promise<boolean>;

  replace(
    market: MarketContext,
    accountId: Id<'Account'>,
    version: number,
    slots: MarketingMailSlots,
  ): Promise<boolean>;

  remove(market: MarketContext, accountId: Id<'Account'>, version: number): Promise<boolean>;

  /** Deletes up to `limit` rows whose latest mail is before `cutoff`; answers how many. */
  purgeLatestBefore(
    market: MarketContext,
    cutoff: Temporal.Instant,
    limit: number,
  ): Promise<number>;
}

export const MARKETING_MAIL_SLOT_REPOSITORY = Symbol('MARKETING_MAIL_SLOT_REPOSITORY');
