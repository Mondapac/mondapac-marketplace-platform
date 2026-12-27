import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { MailBlockReason } from '../../../../platform/mail/mail-blocks';
import type { OpenMailBlock } from '../../domain/mail-block';

/** A one-way mark of an address in one Market, and the key that made it. */
export interface MailAddressMark {
  readonly keyVersion: number;
  readonly mark: Uint8Array;
}

/** Makes the marks. Without its keys there are none, and no mail goes through Amazon SES. */
export interface MailAddressMarks {
  /** The mark of the newest key, for a new block; null without a key. */
  current(market: MarketContext, address: string): MailAddressMark | null;
  /** The marks of every key that is still set, to look a block up. */
  all(market: MarketContext, address: string): readonly MailAddressMark[];
}

export interface MailBlockEvent {
  /** For a first block of the address. */
  readonly id: Id<'MailBlock'>;
  readonly mark: MailAddressMark;
  readonly reason: MailBlockReason;
  readonly eventAt: Temporal.Instant;
  /** When the mail left that bounced or got the complaint. */
  readonly sentAt: Temporal.Instant;
  readonly now: Temporal.Instant;
}

/** What the nightly purge deletes. */
export interface MailBlockPurge {
  /** Bounces whose last event is older, and blocks whose release is older. */
  readonly endedBefore: Temporal.Instant;
  /** Complaints nobody released whose last event is older. */
  readonly complaintsBefore: Temporal.Instant;
}

/**
 * The blocked addresses of one Market (`notifications.mail_blocks`), by mark only. Every method runs
 * inside the caller's unit of work.
 */
export interface MailBlockRepository {
  /**
   * Blocks, or moves the last event on. False when it changes nothing: an event we know, an older one,
   * or one of a mail that left before an admin released the address.
   */
  record(market: MarketContext, event: MailBlockEvent): Promise<boolean>;
  /** What stands against the address and was not released. */
  open(market: MarketContext, marks: readonly MailAddressMark[]): Promise<readonly OpenMailBlock[]>;
  /** Releases every open block of the address; how many there were. */
  release(
    market: MarketContext,
    marks: readonly MailAddressMark[],
    by: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<number>;
  /** Deletes at most `limit`; how many it deleted. */
  purge(market: MarketContext, before: MailBlockPurge, limit: number): Promise<number>;
}

export const MAIL_BLOCK_REPOSITORY = Symbol('MAIL_BLOCK_REPOSITORY');
export const MAIL_ADDRESS_MARKS = Symbol('MAIL_ADDRESS_MARKS');
