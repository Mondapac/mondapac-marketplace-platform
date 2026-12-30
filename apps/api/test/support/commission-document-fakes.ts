import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  CommissionDocumentCipher,
  CommissionDocumentRepository,
  CommissionDocumentTasks,
  CommissionInvoiceTask,
  CommissionLineGroup,
  CommissionPostingReader,
  CommissionReturnTask,
  StoredCommissionDocument,
  StoredCommissionNote,
} from '../../src/modules/commission-payouts/application/ports/commission-documents';
import {
  COMMISSION_TAX_KINDS,
  type CommissionDocumentKind,
  type CommissionDocumentLine,
  type CommissionDocumentParties,
  type CommissionPosting,
} from '../../src/modules/commission-payouts/domain/commission-document';
import { isCredit, type LedgerKind } from '../../src/modules/commission-payouts/domain/ledger';
import type { Payout } from '../../src/modules/commission-payouts/domain/payout';

/**
 * What the statement `commission-payouts.commission-outside` asks: the order brings the seller no money
 * while taxed commission is left on it.
 */
function isBilledOutside(sums: ReadonlyMap<LedgerKind, bigint>): boolean {
  if (!COMMISSION_TAX_KINDS.some((kind) => sums.has(kind))) return false;
  let net = 0n;
  let left = 0n;
  for (const [kind, amount] of sums) {
    const signed = isCredit(kind) ? amount : -amount;
    net += signed;
    if (/^(refund-)?commission(-tax)?$/.test(kind)) left -= signed;
  }
  return net <= 0n && left > 0n;
}

/** What payouts and refunds owe, for the specs that are not about the documents. */
export class RecordingDocumentTasks implements CommissionDocumentTasks {
  readonly invoices: string[] = [];
  readonly returns: string[] = [];

  oweInvoice(_m: MarketContext, { id }: Pick<Payout, 'id'>) {
    // The database has the payout as the key.
    if (this.invoices.includes(id)) throw new Error(`a second invoice task for ${id}`);
    this.invoices.push(id);
    return Promise.resolve();
  }
  oweReturn(_m: MarketContext, { refundId }: Pick<CommissionReturnTask, 'refundId'>) {
    if (!this.returns.includes(refundId)) this.returns.push(refundId);
    return Promise.resolve();
  }
}

type Kept<T> = T & { state: string; due: Temporal.Instant; createdAt: Temporal.Instant };

/** The documents, their tasks and numbers in memory. A posting on two documents throws. */
export class MemoryCommissionDocuments implements CommissionDocumentRepository {
  readonly invoiceTasks = new Map<string, Kept<CommissionInvoiceTask>>();
  readonly returnTasks = new Map<string, Kept<CommissionReturnTask>>();
  readonly numbers = new Map<string, bigint>();
  readonly documents: {
    readonly document: StoredCommissionDocument;
    readonly lines: readonly CommissionDocumentLine[];
  }[] = [];

  oweInvoice(
    _m: MarketContext,
    { id, sellerId, currency }: Pick<Payout, 'id' | 'sellerId' | 'currency'>,
    now: Temporal.Instant,
  ) {
    const task = { payoutId: id, sellerId, currency, attempts: 0 };
    this.invoiceTasks.set(id, { ...task, state: 'pending', due: now, createdAt: now });
    return Promise.resolve();
  }
  oweReturn(
    _m: MarketContext,
    refund: Omit<CommissionReturnTask, 'attempts'>,
    now: Temporal.Instant,
  ) {
    if (!this.returnTasks.has(refund.refundId)) {
      const task = { ...refund, attempts: 0, state: 'pending', due: now, createdAt: now };
      this.returnTasks.set(refund.refundId, task);
    }
    return Promise.resolve();
  }
  private static isDue(task: Kept<object>, now: Temporal.Instant) {
    return task.state === 'pending' && Temporal.Instant.compare(task.due, now) <= 0;
  }
  findDueInvoices(_m: MarketContext, now: Temporal.Instant, limit: number) {
    const due = [...this.invoiceTasks.values()].filter((task) =>
      MemoryCommissionDocuments.isDue(task, now),
    );
    return Promise.resolve(due.slice(0, limit));
  }
  findDueReturns(
    _m: MarketContext,
    {
      now,
      createdBefore,
      limit,
    }: { now: Temporal.Instant; createdBefore: Temporal.Instant; limit: number },
  ) {
    const due = [...this.returnTasks.values()].filter(
      (task) =>
        MemoryCommissionDocuments.isDue(task, now) &&
        Temporal.Instant.compare(task.createdAt, createdBefore) <= 0 &&
        this.holderOf(task.sellerOrderId) !== undefined,
    );
    return Promise.resolve(due.slice(0, limit));
  }
  claimInvoice(_m: MarketContext, payoutId: Id<'Payout'>) {
    return Promise.resolve(this.invoiceTasks.get(payoutId)?.state === 'pending');
  }
  claimReturns(
    _m: MarketContext,
    which: { readonly refundId: Id<'Refund'> } | { readonly sellerId: Id<'Seller'> },
    limit: number,
  ) {
    const open = [...this.returnTasks.values()].filter(
      (task) =>
        task.state === 'pending' &&
        ('refundId' in which ? task.refundId === which.refundId : task.sellerId === which.sellerId),
    );
    return Promise.resolve(open.slice(0, limit));
  }
  private close(tasks: Map<string, Kept<object>>, id: string, state: string) {
    const task = tasks.get(id);
    if (task?.state === 'pending') tasks.set(id, { ...task, state });
  }
  dropInvoice(_m: MarketContext, payoutId: Id<'Payout'>) {
    this.close(this.invoiceTasks, payoutId, 'not-needed');
    return Promise.resolve();
  }
  dropReturns(_m: MarketContext, refundIds: readonly Id<'Refund'>[]) {
    for (const id of refundIds) this.close(this.returnTasks, id, 'not-needed');
    return Promise.resolve();
  }
  countInvoiceRefusal(_m: MarketContext, payoutId: Id<'Payout'>, due: Temporal.Instant) {
    const task = this.invoiceTasks.get(payoutId)!;
    this.invoiceTasks.set(payoutId, { ...task, attempts: task.attempts + 1, due });
    return Promise.resolve(task.attempts + 1);
  }
  countReturnRefusal(_m: MarketContext, refundId: Id<'Refund'>, due: Temporal.Instant) {
    const task = this.returnTasks.get(refundId)!;
    this.returnTasks.set(refundId, { ...task, attempts: task.attempts + 1, due });
    return Promise.resolve(task.attempts + 1);
  }
  nextNumber(_m: MarketContext, sellerId: Id<'Seller'>, series: CommissionDocumentKind) {
    const key = `${sellerId}|${series}`;
    const sequenceNumber = (this.numbers.get(key) ?? 0n) + 1n;
    this.numbers.set(key, sequenceNumber);
    return Promise.resolve({ sequenceNumber, seriesCode: '7KQ4M' });
  }
  issue(
    _m: MarketContext,
    document: StoredCommissionDocument,
    lines: readonly CommissionDocumentLine[],
  ) {
    const known = new Set(this.lines().map((l) => `${l.sellerOrderId}|${l.refundId}`));
    for (const line of lines) {
      const key = `${line.sellerOrderId}|${line.refundId}`;
      if (known.has(key)) throw new Error(`a second document for ${key}`);
      known.add(key);
      if (line.refundId !== null) this.close(this.returnTasks, line.refundId, 'documented');
    }
    this.documents.push({ document, lines });
    if (document.payoutId !== null) this.close(this.invoiceTasks, document.payoutId, 'issued');
    return Promise.resolve();
  }
  lines(): readonly CommissionDocumentLine[] {
    return this.documents.flatMap(({ lines }) => lines);
  }
  private holderOf(sellerOrderId: string) {
    return this.documents.find(({ lines }) =>
      lines.some((line) => line.sellerOrderId === sellerOrderId && line.refundId === null),
    )?.document;
  }
  invoicesOf(_m: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    const found = sellerOrderIds.flatMap((id) => {
      const holder = this.holderOf(id);
      return holder === undefined ? [] : [[id, holder.id] as const];
    });
    return Promise.resolve(new Map<string, Id<'CommissionDocument'>>(found));
  }
  findInvoiceOf(_m: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    return Promise.resolve(this.holderOf(sellerOrderId) ?? null);
  }
  findOfPayout(_m: MarketContext, { id }: Pick<Payout, 'id'>) {
    const found = this.documents.find(({ document }) => document.payoutId === id);
    return Promise.resolve(found?.document ?? null);
  }
  groupsOf(_m: MarketContext, documentId: Id<'CommissionDocument'>) {
    const found = this.documents.find(({ document }) => document.id === documentId);
    return Promise.resolve(
      (found?.lines ?? []).map(
        ({ refundId, basis, commissionRateBps, taxRateBps, base, commission, tax }) =>
          ({
            kind: refundId === null ? 'charge' : 'return',
            ...{ basis, commissionRateBps, taxRateBps, postings: 1, base, commission, tax },
          }) satisfies CommissionLineGroup,
      ),
    );
  }
  notesOf(_m: MarketContext, invoiceId: Id<'CommissionDocument'>, limit: number) {
    const notes = this.documents
      .filter(({ document }) => document.invoiceId === invoiceId)
      .map(({ document, lines }): StoredCommissionNote => ({
        ...document,
        sellerOrderId: lines[0]!.sellerOrderId,
      }))
      .reverse();
    return Promise.resolve({ notes: notes.slice(0, limit), count: notes.length });
  }
}

/** The ledger rows of one seller in memory; `held`: the seller orders a payout holds. */
export class MemoryCommissionPostings implements CommissionPostingReader {
  readonly rows: CommissionPosting[] = [];
  readonly held = new Set<string>();

  hasTaxedCommission() {
    return Promise.resolve(this.rows.some(({ kind }) => COMMISSION_TAX_KINDS.includes(kind)));
  }
  async *postingsOf(
    _m: MarketContext,
    _s: Id<'Seller'>,
    _c: string,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ) {
    // One order per chunk: what comes in several chunks must be read to the end.
    for (const id of sellerOrderIds) {
      yield await Promise.resolve(
        new Map([[id as string, this.rows.filter((row) => row.sellerOrderId === id)]]),
      );
    }
  }
  ordersOutsidePayouts() {
    const orders = [...new Set(this.rows.map(({ sellerOrderId }) => sellerOrderId))];
    return Promise.resolve(
      orders.filter((id) => {
        const sums = new Map<LedgerKind, bigint>();
        for (const { kind, amountMinor } of this.rows.filter((r) => r.sellerOrderId === id)) {
          sums.set(kind, (sums.get(kind) ?? 0n) + amountMinor);
        }
        return !this.held.has(id) && isBilledOutside(sums);
      }),
    );
  }
  heldByPayouts(_m: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    return Promise.resolve(new Set<string>(sellerOrderIds.filter((id) => this.held.has(id))));
  }
}

/** Sealed text that opens until its document's key is destroyed. */
export class FakeCommissionDocumentCipher implements CommissionDocumentCipher {
  readonly destroyed = new Set<string>();

  seal(_m: MarketContext, documentId: string, parties: CommissionDocumentParties) {
    return Promise.resolve(JSON.stringify({ documentId, parties }));
  }
  open(_m: MarketContext, documentId: string, sealed: string) {
    if (this.destroyed.has(documentId)) return Promise.resolve(null);
    const read = JSON.parse(sealed) as { documentId: string; parties: CommissionDocumentParties };
    if (read.documentId !== documentId) throw new Error('sealed for another document');
    return Promise.resolve(read.parties);
  }
}
