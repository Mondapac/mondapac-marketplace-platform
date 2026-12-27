import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  buyerIsNamed,
  documentNumberOf,
  INVOICE_SERIES,
  invoiceAmounts,
  invoiceKindOf,
  type Invoice,
  type InvoiceParties,
  type InvoiceProblem,
} from '../domain/invoice';
import type { OrderState, SellerOrder } from '../domain/order';
import type {
  InvoiceGate,
  InvoiceLimits,
  InvoicePartiesCipher,
  InvoicePeople,
  InvoiceRepository,
  InvoiceTask,
} from './ports/invoicing';
import { orderUnitKey, type OrderLabels } from './ports/order-labels';
import type { OrderRepository } from './ports/order.repository';
import type { SellerZones } from './ports/seller-zones';
import type { ShipToCipher } from './ports/ship-to-cipher';
import { parseOrderId, type ReadFailure } from './read-flow';

// Invoices of paid orders (tax 3.1; ADR-0073, addendum of 27 Dec 2026). The payment never waits for
// one: the event of a paid order writes a task per seller order while invoices are open in the Market,
// and the worker issues from the tasks. So an order that was paid while invoices were closed never gets
// one later, and closing them stops the open tasks until they are opened again.

const INVOICE_BATCH = 20;
/** The refusals after which a seller order's invoice is reported as stuck (once, at this count). */
export const INVOICE_STUCK_ATTEMPTS = 5;
/** The wait after a refusal doubles from one minute, up to this many minutes. */
const MAX_WAIT_MINUTES = 360;

export interface InvoicingDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly orders: OrderRepository;
  readonly invoices: InvoiceRepository;
  readonly gate: InvoiceGate;
  readonly limits: InvoiceLimits;
  readonly people: InvoicePeople;
  readonly cipher: InvoicePartiesCipher;
  readonly labels: OrderLabels;
  readonly sellerZones: SellerZones;
  readonly shipTo: ShipToCipher;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/** Why no invoice could be issued now. A code only: it is logged. */
export type InvoiceRefusal =
  | InvoiceProblem
  | 'ordering.order-not-found'
  | 'ordering.invoice.seller-details-missing'
  /** A registered seller without its tax number: a tax invoice has to carry it. */
  | 'ordering.invoice.seller-tax-number-missing'
  | 'ordering.invoice.buyer-name-missing'
  | 'ordering.invoice.unavailable';

export interface InvoiceIssuing {
  readonly issued: number;
  readonly failed: readonly { readonly sellerOrderId: string; readonly code: InvoiceRefusal }[];
  /** Seller orders whose refusals just reached the threshold: ids, count and code only. */
  readonly stuck: readonly {
    readonly sellerOrderId: string;
    readonly attempts: number;
    readonly code: InvoiceRefusal;
  }[];
}

/** `plan-invoices`: the tasks of one paid order. Nothing while invoices are closed. */
export async function planInvoices(
  deps: InvoicingDependencies,
  context: CallContext,
  input: { readonly orderId: unknown },
): Promise<Result<{ readonly planned: number }, ReadFailure>> {
  const parsed = parseOrderId(input?.orderId);
  if (!parsed.ok) return parsed;
  const orderId = parsed.value;
  if (!(await deps.gate.isOpen(context))) return ok({ planned: 0 });
  const { market } = context;
  return deps.unitOfWork.run(market, async () => {
    const order = await deps.orders.findById(market, orderId);
    if (order === null) return err({ code: 'ordering.order-not-found' } as const);
    if (order.status !== 'confirmed') return ok({ planned: 0 });
    const tasks = order.sellerOrders
      .filter((seller) => invoiceKindOf(seller) !== null)
      .map((seller) => ({ sellerOrderId: seller.id, orderId, sellerId: seller.sellerId }));
    await deps.invoices.addTasks(market, tasks, deps.clock.now());
    return ok({ planned: tasks.length });
  });
}

/** `issue-invoices`: the invoices of up to 20 due tasks. Throws when the gate cannot be read. */
export async function issueInvoices(
  deps: InvoicingDependencies,
  context: CallContext,
): Promise<Result<InvoiceIssuing, never>> {
  const { market } = context;
  if (!(await deps.gate.isOpen(context))) return ok({ issued: 0, failed: [], stuck: [] });
  const due = await deps.unitOfWork.run<readonly InvoiceTask[], never>(
    market,
    async () => ok(await deps.invoices.findDueTasks(market, deps.clock.now(), INVOICE_BATCH)),
    { readOnly: true },
  );
  if (!due.ok) return due;
  let issued = 0;
  const failed: { sellerOrderId: string; code: InvoiceRefusal }[] = [];
  const stuck: { sellerOrderId: string; attempts: number; code: InvoiceRefusal }[] = [];
  for (const task of due.value) {
    let outcome: 'issued' | 'already-issued' | InvoiceRefusal;
    try {
      outcome = await issueOne(deps, context, task);
    } catch {
      // A fault of one seller's facts never holds up the others. Its text may quote a name: not kept.
      outcome = 'ordering.invoice.unavailable';
    }
    if (outcome === 'issued') issued += 1;
    if (outcome === 'issued' || outcome === 'already-issued') continue;
    const code = outcome;
    const { sellerOrderId } = task;
    failed.push({ sellerOrderId, code });
    const minutes = Math.min(2 ** Math.min(task.attempts, 9), MAX_WAIT_MINUTES);
    const counted = await deps.unitOfWork.run<number, never>(market, async () =>
      ok(
        await deps.invoices.countRefusal(market, sellerOrderId, deps.clock.now().add({ minutes })),
      ),
    );
    if (counted.ok && counted.value === INVOICE_STUCK_ATTEMPTS) {
      stuck.push({ sellerOrderId, attempts: counted.value, code });
    }
  }
  return ok({ issued, failed, stuck });
}

async function issueOne(
  deps: InvoicingDependencies,
  context: CallContext,
  task: InvoiceTask,
): Promise<'issued' | 'already-issued' | InvoiceRefusal> {
  const { market } = context;
  const read = await deps.unitOfWork.run<OrderState | null, never>(
    market,
    async () => ok(await deps.orders.findById(market, task.orderId)),
    { readOnly: true },
  );
  const order = read.ok ? read.value : null;
  const seller = order?.sellerOrders.find((each) => each.id === task.sellerOrderId);
  if (order === null || seller === undefined) return 'ordering.order-not-found';
  const kind = invoiceKindOf(seller);
  if (kind === null) return 'ordering.invoice.amounts-unusable';

  // Everything from other modules is read before the unit that writes; the audited read of the seller's
  // details comes last, so a try that cannot succeed leaves no row about it.
  const labels = await deps.labels.unitLabelsOf(
    context,
    order.lines.filter((line) => line.sellerOrderId === seller.id),
  );
  const amounts = invoiceAmounts(order, seller, (line) => labels.get(orderUnitKey(line)));
  if (typeof amounts === 'string') return amounts;
  const sums = {
    orderTotal: order.total.amount,
    buyerNamedFrom: await deps.limits.buyerNamedFrom(context),
  };
  const buyerName = buyerIsNamed(sums) ? await buyerNameOf(deps, context, order) : null;
  if (buyerIsNamed(sums) && buyerName === null) return 'ordering.invoice.buyer-name-missing';
  const zone = await deps.sellerZones.zoneOf(context, seller.sellerId);
  const sellerDetails = await deps.people.sellerOf(context, seller.sellerId, seller.id);
  if (sellerDetails === null) return 'ordering.invoice.seller-details-missing';
  if (kind === 'tax-document' && sellerDetails.taxNumber === null) {
    return 'ordering.invoice.seller-tax-number-missing';
  }
  return issue(deps, context, { seller: sellerDetails, buyerName }, (id, sequenceNumber) => {
    const issuedAt = deps.clock.now();
    return {
      ...amounts,
      ...sums,
      ...factsOf(order, seller),
      id,
      kind,
      sequenceNumber,
      documentNumber: documentNumberOf(sequenceNumber),
      issuedAt,
      issuedOn: issuedAt.toZonedDateTimeISO(zone).toPlainDate(),
      zone,
    };
  });
}

const factsOf = (order: OrderState, seller: SellerOrder) => ({
  orderId: order.id,
  sellerOrderId: seller.id,
  sellerId: seller.sellerId,
  currency: order.total.currency,
});

/** The unit that takes the number and writes the invoice: both or neither. */
async function issue(
  deps: InvoicingDependencies,
  context: CallContext,
  parties: InvoiceParties,
  invoiceOf: (id: Id<'Invoice'>, sequenceNumber: bigint) => Omit<Invoice, 'partiesSealed'>,
): Promise<'issued' | 'already-issued'> {
  const { market } = context;
  const id = deps.ids.next<'Invoice'>();
  const draft = invoiceOf(id, 0n);
  const done = await deps.unitOfWork.run<'issued' | 'already-issued', never>(market, async () => {
    // Locks the task: of two workers with the same task the second one finds it issued.
    if (!(await deps.invoices.claimTask(market, draft.sellerOrderId))) return ok('already-issued');
    const partiesSealed = await deps.cipher.seal(market, id, parties);
    const number = await deps.invoices.nextNumber(market, draft.sellerId, INVOICE_SERIES);
    await deps.invoices.issue(market, { ...invoiceOf(id, number), partiesSealed });
    return ok('issued');
  });
  if (!done.ok) return done.error;
  return done.value;
}

/** The name on the account; without one, the name the buyer gave for the delivery of this order. */
async function buyerNameOf(
  deps: InvoicingDependencies,
  context: CallContext,
  order: OrderState,
): Promise<string | null> {
  const name = (await deps.people.buyerNameOf(context, order.accountId))?.trim() ?? '';
  if (name !== '') return name;
  if (order.shipToSealed === null) return null;
  const opened = await deps.shipTo.open(context.market, order.accountId, order.shipToSealed);
  if (!opened.ok) return null;
  const { recipientFirstName, recipientLastName } = opened.value;
  return `${recipientFirstName} ${recipientLastName}`.trim() || null;
}
