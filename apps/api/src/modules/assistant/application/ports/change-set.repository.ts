import type { CallContext, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  ChangeSet,
  ChangeSetRight,
  ChangeSetRow,
  StoredChangeSet,
} from '../../domain/change-set';

/** The seller user a change set belongs to; every read and write is filtered by both ids. */
export interface ChangeSetHolder {
  readonly sellerId: string;
  readonly accountId: string;
}

/**
 * `assistant.change_sets` and their rows (seller assistant phase 1, PR 4). Every method runs inside
 * the caller's unit of work and is scoped by the Market. A set of another seller user (a teammate's
 * too) is never found: the holder is part of every filter, so the caller cannot tell it exists.
 */
export interface ChangeSetRepository {
  /**
   * Open sets of the seller (any user): not discarded, not expired at `now`. The cap it feeds is a
   * soft cap: counted, then inserted, without a lock, so n concurrent turns can pass it by up to
   * n - 1 (each turn is bounded by the user's message rate; a set lives 30 minutes).
   */
  liveCount(market: MarketContext, sellerId: string, now: Temporal.Instant): Promise<number>;
  /** Writes the set and its rows. */
  insert(market: MarketContext, changeSet: ChangeSet): Promise<void>;
  /** The holder's set with its rows and which were used, whatever its state; null otherwise. */
  find(market: MarketContext, holder: ChangeSetHolder, id: string): Promise<StoredChangeSet | null>;
  /** Discards the holder's open set; false when it is not found, expired or already discarded. */
  discard(
    market: MarketContext,
    holder: ChangeSetHolder,
    id: string,
    now: Temporal.Instant,
  ): Promise<boolean>;
  /**
   * Uses one row of the holder's open set, once (one statement: two saves never both use it).
   * Returns the row, or null when the set is not the holder's, is discarded or expired, has no row
   * with that target or the row was used already.
   */
  useRow(
    market: MarketContext,
    holder: ChangeSetHolder,
    id: string,
    targetKey: string,
    now: Temporal.Instant,
  ): Promise<ChangeSetRow | null>;
  /** Deletes at most `limit` sets that expired before `before` (their rows go with them). */
  purgeExpired(market: MarketContext, before: Temporal.Instant, limit: number): Promise<number>;
}

export const CHANGE_SET_REPOSITORY = Symbol('CHANGE_SET_REPOSITORY');

/**
 * Which change-set rights the calling seller user holds now (design section 12: checked when a set
 * is made, read and used): `price` = `pricing.price.edit`, `stock` = `inventory.stock.edit`,
 * `draft` = `catalog.own-product.edit`. Asked of the use-case gate, so a removed team member or a
 * changed role loses the rows at once. Any failure answers no rights.
 */
export interface ChangeSetAccess {
  rights(context: CallContext): Promise<ReadonlySet<ChangeSetRight>>;
}

export const CHANGE_SET_ACCESS = Symbol('CHANGE_SET_ACCESS');
