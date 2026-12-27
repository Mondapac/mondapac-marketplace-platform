import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { AdjustmentNote } from '../../domain/adjustment-note';

/** A refund of an invoiced sale whose note is still to be issued. */
export interface AdjustmentNoteTask {
  readonly refundId: Id<'Refund'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  /** The refusals so far. */
  readonly attempts: number;
}

/** The notes of refunds and the tasks they are issued from; every call in a unit. */
export interface AdjustmentNoteRepository {
  /**
   * Writes a task for each succeeded refund of goods of the seller order, when the seller order has an
   * invoice or is to have one; a refund that has its task is left as it is. Answers how many.
   */
  addTasks(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    now: Temporal.Instant,
  ): Promise<number>;
  /**
   * The same for the refunds of the Market requested since `since`, whichever their seller order: what a
   * lost event left out. Answers how many.
   */
  addMissedTasks(
    market: MarketContext,
    since: Temporal.Instant,
    now: Temporal.Instant,
  ): Promise<number>;
  /** The open tasks due at `now` whose invoice is no longer waited for, the longest due first. */
  findDueTasks(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly AdjustmentNoteTask[]>;
  /** Takes the task for this unit, as `InvoiceRepository.claimTask` does. */
  claimTask(market: MarketContext, refundId: Id<'Refund'>): Promise<boolean>;
  /** Closes the open task of a seller order that gets no invoice. */
  dropTask(market: MarketContext, refundId: Id<'Refund'>): Promise<void>;
  /** Counts a refusal and sets when to try again; answers the count (0: the task is not open). */
  countRefusal(
    market: MarketContext,
    refundId: Id<'Refund'>,
    nextAttemptAt: Temporal.Instant,
  ): Promise<number>;
  /** Writes the note with its lines and closes its task. */
  issue(market: MarketContext, note: AdjustmentNote): Promise<void>;
  /** The notes of the invoices, in the order of their numbers. */
  listOfInvoices(
    market: MarketContext,
    invoiceIds: readonly Id<'Invoice'>[],
  ): Promise<readonly AdjustmentNote[]>;
}
export const ADJUSTMENT_NOTE_REPOSITORY = Symbol('ORDERING_ADJUSTMENT_NOTE_REPOSITORY');
