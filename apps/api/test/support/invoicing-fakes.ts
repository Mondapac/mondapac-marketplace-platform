import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  InvoicePartiesCipher,
  InvoiceRepository,
  InvoiceTask,
} from '../../src/modules/ordering/application/ports/invoicing';
import type {
  AdjustmentNoteRepository,
  AdjustmentNoteTask,
} from '../../src/modules/ordering/application/ports/adjustment-notes';
import type { AdjustmentNote } from '../../src/modules/ordering/domain/adjustment-note';
import type { Refund } from '../../src/modules/ordering/domain/refund';
import type {
  Invoice,
  InvoiceFacts,
  InvoiceParties,
  InvoiceSeries,
} from '../../src/modules/ordering/domain/invoice';

/** Invoices, tasks and number series in memory (tax 3.1). */
export class MemoryInvoices implements InvoiceRepository {
  readonly tasks = new Map<string, InvoiceTask & { state: string; due: Temporal.Instant }>();
  readonly numbers = new Map<string, bigint>();
  readonly rows: Invoice[] = [];

  hasTasks(_m: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    return Promise.resolve(sellerOrderIds.some((each) => this.tasks.has(each)));
  }
  dropTask(_m: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    this.close(sellerOrderId, 'not-needed');
    return Promise.resolve();
  }
  private close(sellerOrderId: Id<'SellerOrder'>, state: string) {
    this.tasks.set(sellerOrderId, { ...this.tasks.get(sellerOrderId)!, state, factsSealed: '' });
  }
  addTasks(
    _m: MarketContext,
    tasks: readonly Omit<InvoiceTask, 'attempts'>[],
    now: Temporal.Instant,
  ) {
    for (const task of tasks) {
      if (this.tasks.has(task.sellerOrderId)) continue;
      this.tasks.set(task.sellerOrderId, { ...task, attempts: 0, state: 'pending', due: now });
    }
    return Promise.resolve();
  }
  findDueTasks(_m: MarketContext, now: Temporal.Instant, limit: number) {
    return Promise.resolve(
      [...this.tasks.values()]
        .filter((t) => t.state === 'pending' && Temporal.Instant.compare(t.due, now) <= 0)
        .slice(0, limit),
    );
  }
  claimTask(_m: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    return Promise.resolve(this.tasks.get(sellerOrderId)?.state === 'pending');
  }
  countRefusal(_m: MarketContext, sellerOrderId: Id<'SellerOrder'>, due: Temporal.Instant) {
    const task = this.tasks.get(sellerOrderId)!;
    this.tasks.set(sellerOrderId, { ...task, attempts: task.attempts + 1, due });
    return Promise.resolve(task.attempts + 1);
  }
  nextNumber(_m: MarketContext, sellerId: Id<'Seller'>, series: InvoiceSeries) {
    const key = `${sellerId}|${series}`;
    const next = (this.numbers.get(key) ?? 0n) + 1n;
    this.numbers.set(key, next);
    return Promise.resolve(next);
  }
  issue(_m: MarketContext, invoice: Invoice) {
    this.rows.push(invoice);
    this.close(invoice.sellerOrderId, 'issued');
    return Promise.resolve();
  }
  listOfOrder(_m: MarketContext, orderId: Id<'Order'>) {
    return Promise.resolve(this.rows.filter((row) => row.orderId === orderId));
  }
  findOfSellerOrder(_m: MarketContext, of: Id<'SellerOrder'>, sellerId: Id<'Seller'>) {
    return Promise.resolve(
      this.rows.find((row) => row.sellerOrderId === of && row.sellerId === sellerId) ?? null,
    );
  }
}

/** The notes of refunds and their tasks in memory (tax 3.2), with the refunds they are about. */
export class MemoryAdjustmentNotes implements AdjustmentNoteRepository {
  readonly refunds: Refund[] = [];
  readonly tasks = new Map<string, AdjustmentNoteTask & { state: string; due: Temporal.Instant }>();
  readonly rows: AdjustmentNote[] = [];

  constructor(private readonly invoices: MemoryInvoices) {}

  findById(_m: MarketContext, refundId: Id<'Refund'>) {
    return Promise.resolve(this.refunds.find((refund) => refund.id === refundId) ?? null);
  }
  addTasks(_m: MarketContext, sellerOrderId: Id<'SellerOrder'>, now: Temporal.Instant) {
    const state = this.invoices.tasks.get(sellerOrderId)?.state ?? 'not-needed';
    const wanted = this.refunds.filter(
      (refund) =>
        state !== 'not-needed' &&
        refund.sellerOrderId === sellerOrderId &&
        refund.state === 'succeeded' &&
        refund.lines.length > 0 &&
        !this.tasks.has(refund.id),
    );
    for (const { id: refundId, sellerId } of wanted) {
      const task = { refundId, sellerOrderId, sellerId, attempts: 0 };
      this.tasks.set(refundId, { ...task, state: 'pending', due: now });
    }
    return Promise.resolve(wanted.length);
  }
  async addMissedTasks(m: MarketContext, since: Temporal.Instant, now: Temporal.Instant) {
    let added = 0;
    for (const { sellerOrderId, requestedAt } of this.refunds) {
      if (Temporal.Instant.compare(requestedAt, since) < 0) continue;
      added += await this.addTasks(m, sellerOrderId, now);
    }
    return added;
  }
  findDueTasks(_m: MarketContext, now: Temporal.Instant, limit: number) {
    return Promise.resolve(
      [...this.tasks.values()]
        .filter(
          (task) =>
            task.state === 'pending' &&
            Temporal.Instant.compare(task.due, now) <= 0 &&
            this.invoices.tasks.get(task.sellerOrderId)?.state !== 'pending',
        )
        .slice(0, limit),
    );
  }
  claimTask(_m: MarketContext, refundId: Id<'Refund'>) {
    return Promise.resolve(this.tasks.get(refundId)?.state === 'pending');
  }
  dropTask(_m: MarketContext, refundId: Id<'Refund'>) {
    this.tasks.set(refundId, { ...this.tasks.get(refundId)!, state: 'not-needed' });
    return Promise.resolve();
  }
  countRefusal(_m: MarketContext, refundId: Id<'Refund'>, due: Temporal.Instant) {
    const task = this.tasks.get(refundId)!;
    this.tasks.set(refundId, { ...task, attempts: task.attempts + 1, due });
    return Promise.resolve(task.attempts + 1);
  }
  issue(_m: MarketContext, note: AdjustmentNote) {
    this.rows.push(note);
    this.tasks.set(note.refundId, { ...this.tasks.get(note.refundId)!, state: 'issued' });
    return Promise.resolve();
  }
  listOfInvoices(_m: MarketContext, invoiceIds: readonly Id<'Invoice'>[]) {
    return Promise.resolve(this.rows.filter((row) => invoiceIds.includes(row.invoiceId)));
  }
}

/** Readable text in place of a cipher; an empty value is an invoice whose key was destroyed. */
export class FakeInvoicePartiesCipher implements InvoicePartiesCipher {
  createKey() {
    return Promise.resolve();
  }
  sealFacts(_m: MarketContext, invoiceId: Id<'Invoice'>, facts: InvoiceFacts) {
    return Promise.resolve(`${invoiceId}|${JSON.stringify(facts)}`);
  }
  openFacts(_m: MarketContext, invoiceId: Id<'Invoice'>, sealed: string) {
    return Promise.resolve(JSON.parse(sealed.slice(invoiceId.length + 1)) as InvoiceFacts);
  }
  seal(_m: MarketContext, invoiceId: Id<'Invoice'>, parties: InvoiceParties) {
    return Promise.resolve(`${invoiceId}|${JSON.stringify(parties)}`);
  }
  open(_m: MarketContext, invoiceId: Id<'Invoice'>, sealed: string) {
    return Promise.resolve(
      sealed === '' ? null : (JSON.parse(sealed.slice(invoiceId.length + 1)) as InvoiceParties),
    );
  }
}
