import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../platform/events/event-delivery';
import { movesOn, recordPage, type DeliveryCostsDependencies } from './delivery-costs-sync';
import type { CourierInvoiceSources } from './ports/courier-invoice-sources';
import type {
  CourierInvoiceFact,
  CourierInvoiceStore,
  CourierInvoiceSync,
} from './ports/courier-invoice-store';
import {
  INVOICE_TAX_BACKFILL_KIND,
  type BackfillProgress,
  type BackfillProgressStore,
} from './ports/backfill-progress-store';
import type { ClosedWindow } from './ports/delivery-cost-sources';
import type { SourceUnavailable } from './ports/report-sources';

export interface CourierInvoicesDependencies extends DeliveryCostsDependencies {
  readonly invoiceSources: CourierInvoiceSources;
  readonly invoiceStore: CourierInvoiceStore;
}

export type CourierInvoiceFailure = SourceUnavailable | { readonly code: 'validation.failed' };

const unavailable = (cause: string): SourceUnavailable => ({
  code: 'reporting.source-unavailable',
  cause,
});

/** The most pages of changed invoices the reconcile reads: far above a week's invoices. */
const MAX_INVOICE_PAGES = 1_000;

/** Reads some invoices again, outside any unit; the time of the read is taken before it. */
async function readInvoices(
  deps: CourierInvoicesDependencies,
  context: CallContext,
  invoiceIds: readonly string[],
): Promise<Result<readonly CourierInvoiceFact[], SourceUnavailable>> {
  const readAt = deps.clock.now();
  const read = await deps.invoiceSources.invoices(context, invoiceIds);
  return read.ok ? ok(read.value.map((source) => ({ source, readAt }))) : read;
}

/**
 * The event worker of a confirmed, voided or settled invoice: records the invoice and asks for its
 * deliveries to be read again, once per event. An invoice can bill thousands of deliveries, more than
 * one event handler has time for, so {@link syncCourierInvoices} reads them in pages.
 */
export async function recordCourierInvoiceFromEvent(
  deps: CourierInvoicesDependencies,
  context: CallContext,
  delivery: EventDelivery,
  requested: string,
): Promise<Result<{ readonly handled: boolean }, CourierInvoiceFailure>> {
  const invoiceId = parseId<'CourierInvoice'>(typeof requested === 'string' ? requested : '');
  if (!invoiceId.ok) return err({ code: 'validation.failed' });
  const facts = await readInvoices(deps, context, [invoiceId.value]);
  if (!facts.ok) return facts;
  // The event follows the change it names, so shipping knows the invoice; retried, then alerted.
  if (facts.value.length === 0) return err(unavailable('shipping invoice unknown'));
  const done = await deps.unitOfWork.runOnce(context.market, delivery, async () => {
    await deps.invoiceStore.put(context.market, facts.value);
    await deps.invoiceStore.requestSync(context.market, invoiceId.value, deps.clock.now());
    return ok(null);
  });
  return done.ok ? ok({ handled: done.value.handled }) : done;
}

/** The job's name, which its logs carry. */
const SYNC_JOB = 'reporting.sync-courier-invoices';

/** The most pages one run reads (2,000 deliveries), and how long it starts new ones for. */
export const INVOICE_SYNC_PAGES_PER_RUN = 20;
export const INVOICE_SYNC_BUDGET_MS = 60_000;
/** The invoices that may fail in one run before it stops: an owner that is down fails them all. */
const MAX_FAILED_INVOICES = 5;

export interface CourierInvoiceSyncLimits {
  readonly maxPages: number;
  readonly budgetMs: number;
}

const DEFAULT_LIMITS: CourierInvoiceSyncLimits = {
  maxPages: INVOICE_SYNC_PAGES_PER_RUN,
  budgetMs: INVOICE_SYNC_BUDGET_MS,
};

export interface CourierInvoiceSyncCounts {
  readonly deliveries: number;
  /** Deliveries that were refused: logged by id, passed over, and left to the nightly reconcile. */
  readonly failedFacts: number;
  readonly pages: number;
  readonly invoicesFinished: number;
}

interface SyncedPage {
  readonly deliveries: number;
  readonly refused: number;
  readonly finished: boolean;
}

/**
 * The next page of one invoice. The cursor is saved in its own unit after the page is written. A
 * failed read, a cursor that does not move on, or a delivery that failed for a reason that may pass
 * is an error, and the cursor stays where it was.
 */
async function syncNextPage(
  deps: CourierInvoicesDependencies,
  context: CallContext,
  sync: CourierInvoiceSync,
): Promise<Result<SyncedPage, SourceUnavailable>> {
  const { market } = context;
  const page = await deps.invoiceSources.deliveriesOf(context, sync.invoiceId, sync.after);
  if (!page.ok) return page;
  const { items, next } = page.value;
  if (!movesOn(next, sync.after)) return err(unavailable('invoice deliveries cursor'));
  const written = await recordPage(deps, context, items, SYNC_JOB);
  if (!written.ok) return written;
  const { deliveries, refused, transient } = written.value;
  if (transient > 0) return err(unavailable('delivery cost write'));
  const saved = await deps.unitOfWork.run<boolean, SourceUnavailable>(market, async () =>
    ok(
      await deps.invoiceStore.advance(market, sync, {
        after: next ?? items[items.length - 1] ?? sync.after,
        failedFacts: sync.failedFacts + refused,
        finished: next === null,
      }),
    ),
  );
  return saved.ok ? ok({ deliveries, refused, finished: saved.value && next === null }) : saved;
}

/**
 * Reads again the deliveries of the invoices an event asked for, the longest waiting first, a page
 * at a time. A run that stops goes on from the saved cursor; an event that asks for the invoice
 * meanwhile starts it again. Safe to overlap: an older read never replaces a newer one. An invoice
 * that fails is passed over for the rest of the run, so it never holds the others up; the run then
 * answers its first failure and the next run tries that invoice again.
 */
export async function syncCourierInvoices(
  deps: CourierInvoicesDependencies,
  context: CallContext,
  limits: CourierInvoiceSyncLimits = DEFAULT_LIMITS,
): Promise<Result<CourierInvoiceSyncCounts, SourceUnavailable>> {
  const { market } = context;
  const startedAt = deps.clock.now();
  const failed = new Map<string, SourceUnavailable>();
  let counts: CourierInvoiceSyncCounts = {
    deliveries: 0,
    failedFacts: 0,
    pages: 0,
    invoicesFinished: 0,
  };
  while (
    counts.pages < limits.maxPages &&
    failed.size < MAX_FAILED_INVOICES &&
    deps.clock.now().since(startedAt).total({ unit: 'milliseconds' }) < limits.budgetMs
  ) {
    const pending = await deps.unitOfWork.run<readonly CourierInvoiceSync[], SourceUnavailable>(
      market,
      async () => ok(await deps.invoiceStore.pending(market, failed.size + 1)),
      { readOnly: true },
    );
    if (!pending.ok) return pending;
    const sync = pending.value.find(({ invoiceId }) => !failed.has(invoiceId));
    if (sync === undefined) break;
    const page = await syncNextPage(deps, context, sync);
    if (!page.ok) {
      failed.set(sync.invoiceId, page.error);
      continue;
    }
    counts = {
      deliveries: counts.deliveries + page.value.deliveries,
      failedFacts: counts.failedFacts + page.value.refused,
      pages: counts.pages + 1,
      invoicesFinished: counts.invoicesFinished + (page.value.finished ? 1 : 0),
    };
  }
  const [failure] = failed.values();
  return failure === undefined ? ok(counts) : err(failure);
}

/** Records one page of the invoices that changed in the window, by id after `after`. */
async function recordChangedInvoices(
  deps: CourierInvoicesDependencies,
  context: CallContext,
  window: ClosedWindow,
  after: string | null,
): Promise<Result<{ readonly invoices: number; readonly next: string | null }, SourceUnavailable>> {
  const page = await deps.invoiceSources.changed(context, window, after);
  if (!page.ok) return page;
  const { items, next } = page.value;
  if (!movesOn(next, after)) return err(unavailable('invoices cursor'));
  const facts = await readInvoices(deps, context, items);
  if (!facts.ok) return facts;
  const saved = await deps.unitOfWork.run<null, SourceUnavailable>(context.market, async () => {
    await deps.invoiceStore.put(context.market, facts.value);
    return ok(null);
  });
  return saved.ok ? ok({ invoices: facts.value.length, next }) : saved;
}

/**
 * The nightly reconcile of the invoices themselves: those that changed in the window are recorded
 * again. Their deliveries are on shipping's own change list, so they are not asked for here.
 */
export async function reconcileCourierInvoices(
  deps: CourierInvoicesDependencies,
  context: CallContext,
  window: ClosedWindow,
): Promise<Result<number, SourceUnavailable>> {
  let invoices = 0;
  let after: string | null = null;
  for (let pages = 1; pages <= MAX_INVOICE_PAGES; pages += 1) {
    const page = await recordChangedInvoices(deps, context, window, after);
    if (!page.ok) return page;
    invoices += page.value.invoices;
    if (page.value.next === null) return ok(invoices);
    after = page.value.next;
  }
  return err(unavailable('invoices cursor'));
}

export interface InvoiceTaxBackfillDependencies extends CourierInvoicesDependencies {
  readonly progress: BackfillProgressStore;
}

/** The most pages of invoices one run of the pass below reads. */
export const INVOICE_TAX_PAGES_PER_RUN = 20;

export interface InvoiceTaxBackfillCounts {
  readonly invoices: number;
  readonly pages: number;
  readonly finished: boolean;
}

/**
 * Records every courier invoice that was ever confirmed again, for the total and the tax of those
 * recorded before the columns (tax section, PR 2.2): every one that last changed before the pass first
 * started, by id; a later change comes from its event or the nightly reconcile. The cursor is saved
 * after each page, so a run that stops or fails goes on from there, and an overlapping run writes one
 * page again at most. An invoice that cannot be written fails the run: there are few, and a tax left
 * out must be seen.
 */
export async function backfillInvoiceTax(
  deps: InvoiceTaxBackfillDependencies,
  context: CallContext,
  maxPages = INVOICE_TAX_PAGES_PER_RUN,
): Promise<Result<InvoiceTaxBackfillCounts, SourceUnavailable>> {
  const { market } = context;
  const started = await deps.unitOfWork.run(market, async () =>
    ok(await deps.progress.startOwn(market, INVOICE_TAX_BACKFILL_KIND, deps.clock.now())),
  );
  if (!started.ok) return started;
  let progress: BackfillProgress<typeof INVOICE_TAX_BACKFILL_KIND> | null = started.value;
  let invoices = 0;
  let pages = 0;
  while (progress !== null && progress.finishedAt === null && pages < maxPages) {
    const from: BackfillProgress<typeof INVOICE_TAX_BACKFILL_KIND> = progress;
    const window = { from: Temporal.Instant.fromEpochMilliseconds(0), to: from.until };
    const page = await recordChangedInvoices(deps, context, window, from.after);
    if (!page.ok) return page;
    const { next } = page.value;
    const saved = await deps.unitOfWork.run(market, async () =>
      ok(
        await deps.progress.advance(market, from, {
          after: next ?? from.after,
          pages: from.pages + 1,
          failedFacts: 0,
          finished: next === null,
        }),
      ),
    );
    if (!saved.ok) return saved;
    invoices += page.value.invoices;
    pages += 1;
    // Null: another run moved the cursor on meanwhile; it carries on from there.
    progress = saved.value;
  }
  return ok({ invoices, pages, finished: progress !== null && progress.finishedAt !== null });
}
