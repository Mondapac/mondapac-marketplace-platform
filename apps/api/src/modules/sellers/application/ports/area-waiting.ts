import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { AreaWaitingConsentVersion, WaitingEmail } from '../../domain/area-waiting';

export type AreaWaitingEntryId = Id<'AreaWaitingEntry'>;

/** A request as it is stored; its address is sealed on the way in. */
export interface NewAreaWaitingEntry {
  readonly id: AreaWaitingEntryId;
  readonly email: WaitingEmail;
  readonly emailIndex: Uint8Array;
  readonly postcode: string;
  readonly consentVersion: AreaWaitingConsentVersion;
  readonly createdAt: Temporal.Instant;
}

/** An entry without its address: only {@link AreaWaitingStore.emailOf} opens that. */
export interface AreaWaitingEntry {
  readonly id: AreaWaitingEntryId;
  readonly emailIndex: Uint8Array;
  readonly postcode: string;
  readonly createdAt: Temporal.Instant;
  readonly confirmedAt: Temporal.Instant | null;
}

/** Entries that are over: never confirmed and made before, or confirmed before. */
export type AreaWaitingOver =
  { readonly unconfirmedBefore: Temporal.Instant } | { readonly confirmedBefore: Temporal.Instant };

/**
 * `sellers.area_waiting_entries` (data design 3.16), in the open unit of the caller. Every removal
 * destroys the key of the row's address with the row.
 */
export interface AreaWaitingStore {
  add(market: MarketContext, entry: NewAreaWaitingEntry): Promise<void>;
  find(market: MarketContext, id: AreaWaitingEntryId): Promise<AreaWaitingEntry | null>;
  /** The address, for one mail; never logged. Null when the entry is gone. */
  emailOf(market: MarketContext, id: AreaWaitingEntryId): Promise<string | null>;
  /**
   * Confirms an entry made after `madeAfter` that nobody confirmed yet, and removes the older confirmed
   * entry of the same address. `raced`: another entry of the address was confirmed at the same moment;
   * the unit must be given up and may be tried again.
   */
  confirm(
    market: MarketContext,
    entry: AreaWaitingEntry,
    at: { readonly now: Temporal.Instant; readonly madeAfter: Temporal.Instant },
  ): Promise<'confirmed' | 'gone' | 'raced'>;
  /** Whether there was such an entry. */
  remove(market: MarketContext, id: AreaWaitingEntryId): Promise<boolean>;

  /** How many entries are over, at most `limit`. */
  countOver(market: MarketContext, over: AreaWaitingOver, limit: number): Promise<number>;
  /** Removes the oldest entries that are over, at most `limit`, and answers how many. */
  removeOver(market: MarketContext, over: AreaWaitingOver, limit: number): Promise<number>;

  /** How many confirmed entries wait for each postcode. */
  waitingByPostcode(market: MarketContext): Promise<ReadonlyMap<string, number>>;
  /** Confirmed entries of these postcodes whose mail may be tried now, the longest waiting first. */
  dueForMail(
    market: MarketContext,
    postcodes: readonly string[],
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly { readonly id: AreaWaitingEntryId; readonly mailAttempts: number }[]>;
  /** Counts one more try from `mailAttempts`; false when another run took it or the entry is gone. */
  claimMail(
    market: MarketContext,
    entry: { readonly id: AreaWaitingEntryId; readonly mailAttempts: number },
    nextMailAt: Temporal.Instant,
  ): Promise<boolean>;
}

export const AREA_WAITING_STORE = Symbol('SELLERS_AREA_WAITING_STORE');

/** What the list computes from the sellers stack secret. No unit is open while it does. */
export interface AreaWaitingSecrets {
  /** The keyed hash an address is found by, inside one Market. */
  emailIndexOf(market: MarketContext, email: WaitingEmail): Uint8Array;
  /**
   * The token of the entry's one link: it confirms the address, and takes it off the list. Always the
   * same for an entry, so nothing of it is stored; it says nothing once the entry is gone.
   */
  tokenOf(market: MarketContext, id: AreaWaitingEntryId): string;
  /** The entry a token was made for in this Market; null for anything else. */
  entryOf(market: MarketContext, token: unknown): AreaWaitingEntryId | null;
}

export const AREA_WAITING_SECRETS = Symbol('SELLERS_AREA_WAITING_SECRETS');

export interface AreaWaitingPolicy {
  /** The storefront pages the mails open; null when the Market has no waiting list. */
  pagesOf(market: MarketContext): { readonly listPage: string; readonly signUpPage: string } | null;
  /**
   * How many months a confirmed entry is kept (the law rule `area-waiting-list`, ADR-0076). Null:
   * delete none, because the rule is on hold or cannot be read. Asked before each batch, outside a unit.
   */
  monthsKept(context: CallContext): Promise<number | null>;
  /** Whether sellers can sign up themselves now; false when that cannot be read. Outside a unit. */
  signUpOpen(context: CallContext): Promise<boolean>;
}

export const AREA_WAITING_POLICY = Symbol('SELLERS_AREA_WAITING_POLICY');
