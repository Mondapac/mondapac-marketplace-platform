import type { Id, MarketContext, Money, Temporal } from '@mondapac/shared-kernel';
import type {
  ClosedCaseGroup,
  DisputeNoteKind,
  DisputeOwner,
  DisputeReminder,
} from '../../domain/dispute-case-work';

/** A note or a seller's answer as stored: the text is sealed. */
export interface StoredDisputeNote {
  readonly id: Id<'DisputeNote'>;
  readonly disputeId: Id<'Dispute'>;
  readonly kind: DisputeNoteKind;
  /** The seller order a seller's answer is about; null on a note. */
  readonly sellerOrderId: Id<'SellerOrder'> | null;
  readonly authorAccountId: Id<'Account'>;
  readonly bodySealed: string;
  readonly createdAt: Temporal.Instant;
}

/**
 * Owners, notes and reminders of the Market's dispute cases (`commission_payouts.dispute_owners`,
 * `dispute_notes`, `dispute_reminders`) and the counts of its closed cases. Runs inside the caller's
 * unit of work; a write takes the case row's lock first (`DisputeRepository.lockCase`).
 */
export interface DisputeCaseWorkRepository {
  ownerOf(market: MarketContext, disputeId: Id<'Dispute'>): Promise<DisputeOwner>;

  /** The owners of several cases; a case without one is absent. */
  ownersOf(
    market: MarketContext,
    disputeIds: readonly Id<'Dispute'>[],
  ): Promise<ReadonlyMap<string, Id<'Account'>>>;

  /** Stores the next owner (`version` is the one before plus one). */
  saveOwner(
    market: MarketContext,
    disputeId: Id<'Dispute'>,
    owner: DisputeOwner,
    change: { readonly by: Id<'Account'>; readonly at: Temporal.Instant },
  ): Promise<void>;

  insertNote(market: MarketContext, note: StoredDisputeNote): Promise<void>;

  /** The internal notes of a case, newest first. */
  notesOf(
    market: MarketContext,
    disputeId: Id<'Dispute'>,
    limit: number,
  ): Promise<readonly StoredDisputeNote[]>;

  /** The latest answer of each seller order of the case. */
  latestAnswers(
    market: MarketContext,
    disputeId: Id<'Dispute'>,
  ): Promise<readonly StoredDisputeNote[]>;

  /** Whether the seller of this part has an answer on the case. */
  hasAnswer(
    market: MarketContext,
    disputeId: Id<'Dispute'>,
    sellerOrderId: Id<'SellerOrder'>,
  ): Promise<boolean>;

  insertReminder(market: MarketContext, reminder: DisputeReminder): Promise<void>;

  /** When each seller order of the case was last reminded. */
  lastReminders(
    market: MarketContext,
    disputeId: Id<'Dispute'>,
  ): Promise<ReadonlyMap<string, Temporal.Instant>>;

  /** The cases that closed at or after `from` (all of them without it), counted in groups. */
  closedSince(
    market: MarketContext,
    from: Temporal.Instant | null,
  ): Promise<readonly ClosedCaseGroup[]>;

  /** The cases that have not ended, per currency. */
  openTotals(
    market: MarketContext,
  ): Promise<readonly { readonly count: number; readonly amount: Money }[]>;
}

export const DISPUTE_CASE_WORK_REPOSITORY = Symbol('COMMISSION_PAYOUTS_DISPUTE_CASE_WORK');
