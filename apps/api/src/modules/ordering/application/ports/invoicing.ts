import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { Invoice, InvoiceFacts, InvoiceParties, InvoiceSeries } from '../../domain/invoice';

/** A paid seller order whose invoice is still to be issued. */
export interface InvoiceTask {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly orderId: Id<'Order'>;
  readonly sellerId: Id<'Seller'>;
  /** The id its invoice will have: the names are sealed under the key of this id. */
  readonly invoiceId: Id<'Invoice'>;
  /** The {@link InvoiceFacts}, sealed. */
  readonly factsSealed: string;
  /** The refusals so far. */
  readonly attempts: number;
}

/** The invoices, their number series and the tasks they are issued from; every call in a unit. */
export interface InvoiceRepository {
  /** Whether any of the seller orders has its task, whatever became of it. */
  hasTasks(market: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]): Promise<boolean>;
  /** Writes a task per seller order; one that exists is left as it is. */
  addTasks(
    market: MarketContext,
    tasks: readonly Omit<InvoiceTask, 'attempts'>[],
    now: Temporal.Instant,
  ): Promise<void>;
  /** The open tasks due at `now`, the longest due first. */
  findDueTasks(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly InvoiceTask[]>;
  /**
   * Takes the task for this unit: locks its row and answers whether it is still open. Another worker
   * that holds it is waited for.
   */
  claimTask(market: MarketContext, sellerOrderId: Id<'SellerOrder'>): Promise<boolean>;
  /** Closes the open task of a seller order that was cancelled before its invoice was issued. */
  dropTask(market: MarketContext, sellerOrderId: Id<'SellerOrder'>): Promise<void>;
  /** Counts a refusal and sets when to try again; answers the count (0: the task is not open). */
  countRefusal(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    nextAttemptAt: Temporal.Instant,
  ): Promise<number>;
  /**
   * The next number of the seller's series. The row lock holds until the unit ends, so the seller's
   * documents take their numbers in turn, and a unit that is rolled back gives its number back.
   */
  nextNumber(market: MarketContext, sellerId: Id<'Seller'>, series: InvoiceSeries): Promise<bigint>;
  /** Writes the invoice with its lines and closes its task. */
  issue(market: MarketContext, invoice: Invoice): Promise<void>;
  /** The invoices of an order, by the place of their seller order. */
  listOfOrder(market: MarketContext, orderId: Id<'Order'>): Promise<readonly Invoice[]>;
  findOfSellerOrder(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    sellerId: Id<'Seller'>,
  ): Promise<Invoice | null>;
}
export const INVOICE_REPOSITORY = Symbol('ORDERING_INVOICE_REPOSITORY');

/** Whether invoices are issued in the Market now. */
export interface InvoiceGate {
  /** The Market's own switch alone: a paid order then gets its tasks. */
  isSwitchedOn(market: MarketContext): boolean;
  /**
   * The Market's own switch and the tax adviser's topic `tax-invoice`, both. Throws when the topic
   * cannot be read: a job tries again and never takes a fault for a "no".
   */
  isOpen(context: CallContext): Promise<boolean>;
  /** The switch and the topic `adjustment-document`: the notes of refunds. Throws as `isOpen` does. */
  notesAreOpen(context: CallContext): Promise<boolean>;
}
export const INVOICE_GATE = Symbol('ORDERING_INVOICE_GATE');

/** The Market's law and tax rule `invoice-limits` (ADR-0076). */
export interface InvoiceLimits {
  /**
   * The total of a whole order, in minor units, from which the buyer is named on its invoices. Null
   * when the Market has no rule in force: then no invoice. Throws when it cannot be read.
   */
  buyerNamedFrom(context: CallContext): Promise<bigint | null>;
}
export const INVOICE_LIMITS = Symbol('ORDERING_INVOICE_LIMITS');

/** Who sold and who bought, for the system actor only. PERSONAL DATA: never logged. */
export interface InvoicePeople {
  /** From the seller's approved business details; null when it has none. Throws on a fault. */
  sellerOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
    sellerOrderId: Id<'SellerOrder'>,
  ): Promise<InvoiceParties['seller'] | null>;
  /** The name on the customer's account; null when it has none. Throws on a fault. */
  buyerNameOf(context: CallContext, accountId: Id<'Account'>): Promise<string | null>;
  /**
   * Whether this admin may see the business details of the seller; a yes leaves the audit row of
   * `sellers` for such a read. False also when it cannot be asked. Outside a unit.
   */
  maySeeSeller(context: CallContext, sellerId: Id<'Seller'>): Promise<boolean>;
}
export const INVOICE_PEOPLE = Symbol('ORDERING_INVOICE_PEOPLE');

/**
 * Seals and opens the names on an invoice under a key of that invoice alone, so that erasing a
 * customer's account leaves the seller's tax record whole.
 */
export interface InvoicePartiesCipher {
  /** Creates the invoice's key: once, in the unit that writes its task. */
  createKey(market: MarketContext, invoiceId: Id<'Invoice'>): Promise<void>;
  sealFacts(market: MarketContext, invoiceId: Id<'Invoice'>, facts: InvoiceFacts): Promise<string>;
  openFacts(market: MarketContext, invoiceId: Id<'Invoice'>, sealed: string): Promise<InvoiceFacts>;
  seal(market: MarketContext, invoiceId: Id<'Invoice'>, parties: InvoiceParties): Promise<string>;
  /** Null when the key was destroyed at the end of the legal retention. */
  open(
    market: MarketContext,
    invoiceId: Id<'Invoice'>,
    sealed: string,
  ): Promise<InvoiceParties | null>;
}
export const INVOICE_PARTIES_CIPHER = Symbol('ORDERING_INVOICE_PARTIES_CIPHER');
