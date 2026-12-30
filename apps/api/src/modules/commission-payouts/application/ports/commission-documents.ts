import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  CommissionDocument,
  CommissionDocumentKind,
  CommissionDocumentLine,
  CommissionDocumentParties,
  CommissionDocumentParty,
  CommissionPosting,
} from '../../domain/commission-document';
import type { Payout } from '../../domain/payout';

export interface CommissionInvoiceTask {
  readonly payoutId: Id<'Payout'>;
  readonly sellerId: Id<'Seller'>;
  readonly currency: string;
  readonly attempts: number;
}

export interface CommissionReturnTask {
  readonly refundId: Id<'Refund'>;
  readonly sellerId: Id<'Seller'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly attempts: number;
}

/** What a payout or a refund owes: written in the unit that made the money final. */
export interface CommissionDocumentTasks {
  /** Once per payout. */
  oweInvoice(
    market: MarketContext,
    payout: Pick<Payout, 'id' | 'sellerId' | 'currency'>,
    now: Temporal.Instant,
  ): Promise<void>;
  /** Once per refund: a second call for one writes nothing. */
  oweReturn(
    market: MarketContext,
    refund: Omit<CommissionReturnTask, 'attempts'>,
    now: Temporal.Instant,
  ): Promise<void>;
}
export const COMMISSION_DOCUMENT_TASKS = Symbol('COMMISSION_PAYOUTS_DOCUMENT_TASKS');

/** One row of an invoice as people read it: orders with the same rates, summed. */
export interface CommissionLineGroup {
  /** What was charged, or given back by a refund. */
  readonly kind: 'charge' | 'return';
  readonly basis: CommissionDocumentLine['basis'];
  readonly commissionRateBps: number | null;
  readonly taxRateBps: number;
  readonly postings: number;
  readonly base: bigint;
  readonly commission: bigint;
  readonly tax: bigint;
}

export type StoredCommissionDocument = CommissionDocument & { readonly partiesSealed: string };

/** The note of a refund with the seller order it is about. */
export type StoredCommissionNote = StoredCommissionDocument & {
  readonly sellerOrderId: Id<'SellerOrder'>;
};

/** The documents of `commission_payouts`, their numbers and their tasks. Inside an open unit. */
export interface CommissionDocumentRepository extends CommissionDocumentTasks {
  findDueInvoices(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly CommissionInvoiceTask[]>;
  /** Returns whose commission an invoice holds, that came before `createdBefore`. */
  findDueReturns(
    market: MarketContext,
    due: {
      readonly now: Temporal.Instant;
      readonly createdBefore: Temporal.Instant;
      readonly limit: number;
    },
  ): Promise<readonly CommissionReturnTask[]>;
  /** Locks the open task until the unit ends; false when it is closed. */
  claimInvoice(market: MarketContext, payoutId: Id<'Payout'>): Promise<boolean>;
  /** The seller's open returns, the oldest first, locked until the unit ends. */
  claimReturns(
    market: MarketContext,
    which: { readonly refundId: Id<'Refund'> } | { readonly sellerId: Id<'Seller'> },
    limit: number,
  ): Promise<readonly CommissionReturnTask[]>;
  /** Closes the task without a document. */
  dropInvoice(market: MarketContext, payoutId: Id<'Payout'>): Promise<void>;
  dropReturns(market: MarketContext, refundIds: readonly Id<'Refund'>[]): Promise<void>;
  /** Counts a refusal and answers how many there were. */
  countInvoiceRefusal(
    market: MarketContext,
    payoutId: Id<'Payout'>,
    nextAttemptAt: Temporal.Instant,
  ): Promise<number>;
  countReturnRefusal(
    market: MarketContext,
    refundId: Id<'Refund'>,
    nextAttemptAt: Temporal.Instant,
  ): Promise<number>;
  /** The next number of the seller's series: no gap, because the unit that takes it uses it. */
  nextNumber(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    series: CommissionDocumentKind,
  ): Promise<{ readonly sequenceNumber: bigint; readonly seriesCode: string }>;
  /** Writes the document with its lines and closes the tasks it answers. */
  issue(
    market: MarketContext,
    document: StoredCommissionDocument,
    lines: readonly CommissionDocumentLine[],
  ): Promise<void>;
  /** The invoice that holds the commission of each seller order; one without is absent. */
  invoicesOf(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<ReadonlyMap<string, Id<'CommissionDocument'>>>;

  /** The invoice that holds the commission of this seller order. */
  findInvoiceOf(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
  ): Promise<Pick<CommissionDocument, 'id' | 'currency'> | null>;

  findOfPayout(
    market: MarketContext,
    payout: Pick<Payout, 'id' | 'sellerId'>,
  ): Promise<StoredCommissionDocument | null>;
  groupsOf(
    market: MarketContext,
    documentId: Id<'CommissionDocument'>,
  ): Promise<readonly CommissionLineGroup[]>;
  /** The notes on an invoice, the newest first, and how many there are. */
  notesOf(
    market: MarketContext,
    invoiceId: Id<'CommissionDocument'>,
    limit: number,
  ): Promise<{ readonly notes: readonly StoredCommissionNote[]; readonly count: number }>;
}
export const COMMISSION_DOCUMENTS = Symbol('COMMISSION_PAYOUTS_DOCUMENTS');

/** The ledger as the documents read it, inside an open unit. */
export interface CommissionPostingReader {
  /** Whether any order of the seller carries the tax on commission: without one nothing is owed. */
  hasTaxedCommission(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    currency: string,
  ): Promise<boolean>;
  /** Every row of these seller orders, in chunks; the rows of one order are in one chunk. */
  postingsOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    currency: string,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): AsyncIterable<ReadonlyMap<string, readonly CommissionPosting[]>>;
  /**
   * The seller orders that bring no money (net zero or below) while taxed commission is left on them,
   * and that no payout and no invoice holds. At most a thousand; the next
   * invoice takes the rest.
   */
  ordersOutsidePayouts(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    currency: string,
  ): Promise<readonly Id<'SellerOrder'>[]>;
  /** Of these seller orders, those a payout holds that has not ended without paying. */
  heldByPayouts(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<ReadonlySet<string>>;
}
export const COMMISSION_POSTINGS = Symbol('COMMISSION_PAYOUTS_POSTINGS');

/** Whether the documents may be issued: the Market's switch and the tax adviser's topics. */
export interface CommissionDocumentGate {
  invoicesAreOpen(context: CallContext): Promise<boolean>;
  notesAreOpen(context: CallContext): Promise<boolean>;
}
export const COMMISSION_DOCUMENT_GATE = Symbol('COMMISSION_PAYOUTS_DOCUMENT_GATE');

/** The rule `commission-returned` as it applies now. Throws when it cannot be read. */
export interface CommissionReturnedRule {
  inForce(context: CallContext): Promise<{
    readonly returnedCommission: 'own-document' | 'next-invoice';
    readonly maxWaitDays: number;
    readonly versionId: string | null;
  }>;
}
export const COMMISSION_RETURNED_RULE = Symbol('COMMISSION_PAYOUTS_RETURNED_RULE');

/** Read outside a unit. Null: not known, so no document. Throws when it cannot be read. */
export interface CommissionDocumentPeople {
  issuer(context: CallContext): Promise<CommissionDocumentParty | null>;
  /** An audited read, for a document about this seller order. */
  seller(
    context: CallContext,
    sellerId: Id<'Seller'>,
    sellerOrderId: Id<'SellerOrder'>,
  ): Promise<CommissionDocumentParty | null>;
}
export const COMMISSION_DOCUMENT_PEOPLE = Symbol('COMMISSION_PAYOUTS_DOCUMENT_PEOPLE');

/** Who may see a seller's legal name and number on a document, beside the seller. */
export interface SellerIdentityAccess {
  /**
   * Whether this admin may see the business details of the seller; a yes leaves the audit row of
   * `sellers` for such a read. False also when it cannot be asked.
   */
  mayShow(context: CallContext, sellerId: Id<'Seller'>): Promise<boolean>;
}
export const SELLER_IDENTITY_ACCESS = Symbol('COMMISSION_PAYOUTS_SELLER_IDENTITY_ACCESS');

export interface CommissionDocumentCipher {
  /** Makes the document's own key and seals under it. Inside the unit that writes the document. */
  seal(
    market: MarketContext,
    documentId: Id<'CommissionDocument'>,
    parties: CommissionDocumentParties,
  ): Promise<string>;
  /** Null when the key was destroyed after the retention. */
  open(
    market: MarketContext,
    documentId: Id<'CommissionDocument'>,
    sealed: string,
  ): Promise<CommissionDocumentParties | null>;
}
export const COMMISSION_DOCUMENT_CIPHER = Symbol('COMMISSION_PAYOUTS_DOCUMENT_CIPHER');
