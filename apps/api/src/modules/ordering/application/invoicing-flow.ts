import { err, ok } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Clock,
  Id,
  IdGenerator,
  MarketContext,
  Result,
} from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  buyerIsNamed,
  documentNumberOf,
  INVOICE_SERIES,
  invoiceAmounts,
  invoiceKindOf,
  soldFor,
  type Invoice,
  type InvoiceFacts,
  type InvoiceParties,
  type InvoiceProblem,
} from '../domain/invoice';
import type { OrderLine, OrderState, SellerOrder } from '../domain/order';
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
// one: the event of a paid order writes a task per seller order while the Market's switch is on, and the
// worker issues from the tasks while the adviser's topic is open too. So an order that was paid while the
// switch was off never gets an invoice, and closing the topic makes the open tasks wait: none is lost.

const INVOICE_BATCH = 20;
/** One run takes this many batches at most; the next run goes on a minute later. */
const MAX_BATCHES = 10;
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
  /** The Market has no rule `invoice-limits` in force. */
  | 'ordering.invoice.limits-missing'
  | 'ordering.invoice.buyer-name-missing'
  | 'ordering.invoice.unavailable';

export interface InvoiceFailure {
  readonly sellerOrderId: string;
  readonly code: InvoiceRefusal;
  /** The class of a fault, never its text: that may quote a name. */
  readonly fault?: string;
}

export interface InvoiceIssuing {
  readonly issued: number;
  readonly failed: readonly InvoiceFailure[];
  /** Seller orders whose refusals just reached the threshold: ids, count and code only. */
  readonly stuck: readonly {
    readonly sellerOrderId: string;
    readonly attempts: number;
    readonly code: InvoiceRefusal;
  }[];
}

/** `plan-invoices`: the tasks of one paid order. Nothing while the Market's switch is off. */
export async function planInvoices(
  deps: InvoicingDependencies,
  context: CallContext,
  input: { readonly orderId: unknown },
): Promise<Result<{ readonly planned: number }, ReadFailure>> {
  const parsed = parseOrderId(input?.orderId);
  if (!parsed.ok) return parsed;
  const orderId = parsed.value;
  const { market } = context;
  if (!deps.gate.isSwitchedOn(market)) return ok({ planned: 0 });
  const order = await orderOf(deps, market, orderId);
  if (order === null) return err({ code: 'ordering.order-not-found' });
  const sellers = order.sellerOrders.filter((seller) => invoiceKindOf(seller) !== null);
  if (order.status !== 'confirmed' || sellers.length === 0) return ok({ planned: 0 });
  const labels = await deps.labels.unitLabelsOf(context, order.lines);
  const buyerName = await buyerNameToKeep(deps, context, order);
  return deps.unitOfWork.run(market, async () => {
    const sellerOrderIds = sellers.map((seller) => seller.id);
    // The event came before. Two at the same moment: the second one's rows are left out.
    if (await deps.invoices.hasTasks(market, sellerOrderIds)) return ok({ planned: 0 });
    const tasks: Omit<InvoiceTask, 'attempts'>[] = [];
    for (const { id: sellerOrderId, sellerId } of sellers) {
      const invoiceId = deps.ids.next<'Invoice'>();
      const items = order.lines.flatMap((line) => {
        const label = labels.get(orderUnitKey(line));
        if (line.sellerOrderId !== sellerOrderId || label === undefined) return [];
        const { productName, variantLabel } = label;
        return [{ orderLineId: line.id, productName, variantLabel }];
      });
      await deps.cipher.createKey(market, invoiceId);
      const factsSealed = await deps.cipher.sealFacts(market, invoiceId, { items, buyerName });
      tasks.push({ sellerOrderId, orderId, sellerId, invoiceId, factsSealed });
    }
    await deps.invoices.addTasks(market, tasks, deps.clock.now());
    return ok({ planned: tasks.length });
  });
}

/** The buyer's name when the order's invoices may have to carry it: null below the Market's limit. */
async function buyerNameToKeep(
  deps: InvoicingDependencies,
  context: CallContext,
  order: OrderState,
): Promise<string | null> {
  // An unknown limit never costs the order its tasks: the name is kept, and issuing decides.
  const limit = await deps.limits.buyerNamedFrom(context).catch(() => null);
  return limit === null || soldFor(order) >= limit ? buyerNameOf(deps, context, order) : null;
}

/** `issue-invoices`: the invoices of the due tasks. Throws when the gate cannot be read. */
export async function issueInvoices(
  deps: InvoicingDependencies,
  context: CallContext,
): Promise<Result<InvoiceIssuing, never>> {
  const { market } = context;
  let issued = 0;
  const failed: InvoiceFailure[] = [];
  const stuck: { sellerOrderId: string; attempts: number; code: InvoiceRefusal }[] = [];
  if (!(await deps.gate.isOpen(context))) return ok({ issued, failed, stuck });
  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    // A refused task is due again a minute later at the earliest, so no batch repeats one.
    const due = await deps.unitOfWork.run<readonly InvoiceTask[], never>(
      market,
      async () => ok(await deps.invoices.findDueTasks(market, deps.clock.now(), INVOICE_BATCH)),
      { readOnly: true },
    );
    if (!due.ok) return due;
    for (const task of due.value) {
      const { sellerOrderId } = task;
      let outcome: IssueOutcome;
      let fault: { readonly fault: string } | undefined;
      try {
        outcome = await issueOne(deps, context, task);
      } catch (error) {
        // A fault of one seller's facts never holds up the others.
        outcome = 'ordering.invoice.unavailable';
        fault = { fault: error instanceof Error ? error.name : 'unknown' };
      }
      if (outcome === 'issued') issued += 1;
      if (outcome === 'issued' || outcome === 'already-closed') continue;
      const code = outcome;
      failed.push({ sellerOrderId, code, ...fault });
      const attempts = await countRefusal(deps, market, task);
      if (attempts === INVOICE_STUCK_ATTEMPTS) stuck.push({ sellerOrderId, attempts, code });
    }
    if (due.value.length < INVOICE_BATCH) break;
  }
  return ok({ issued, failed, stuck });
}

type IssueOutcome = 'issued' | 'already-closed' | InvoiceRefusal;

/** Sets when to try again, later after each refusal; answers the refusals so far. */
async function countRefusal(
  deps: InvoicingDependencies,
  market: MarketContext,
  { sellerOrderId, attempts }: InvoiceTask,
): Promise<number> {
  const minutes = Math.min(2 ** Math.min(attempts, 9), MAX_WAIT_MINUTES);
  const next = deps.clock.now().add({ minutes });
  const counted = await deps.unitOfWork.run<number, never>(market, async () =>
    ok(await deps.invoices.countRefusal(market, sellerOrderId, next)),
  );
  return counted.ok ? counted.value : 0;
}

async function orderOf(
  deps: InvoicingDependencies,
  market: MarketContext,
  orderId: Id<'Order'>,
): Promise<OrderState | null> {
  const read = await deps.unitOfWork.run<OrderState | null, never>(
    market,
    async () => ok(await deps.orders.findById(market, orderId)),
    { readOnly: true },
  );
  return read.ok ? read.value : null;
}

async function issueOne(
  deps: InvoicingDependencies,
  context: CallContext,
  task: InvoiceTask,
): Promise<IssueOutcome> {
  const { market } = context;
  const order = await orderOf(deps, market, task.orderId);
  const seller = order?.sellerOrders.find((each) => each.id === task.sellerOrderId);
  if (order === null || seller === undefined) return 'ordering.order-not-found';
  if (seller.cancelledAt !== null) {
    // The sale was called off before it had an invoice: none is written for it, and no number taken.
    await deps.unitOfWork.run<void, never>(market, async () =>
      ok(await deps.invoices.dropTask(market, seller.id)),
    );
    return 'already-closed';
  }
  const kind = invoiceKindOf(seller);
  if (kind === null) return 'ordering.invoice.amounts-unusable';

  // Everything from other modules is read before the unit that writes. The read of the seller's details
  // is audited, so it comes last.
  const facts = await deps.cipher.openFacts(market, task.invoiceId, task.factsSealed);
  const nameOf = await itemNames(deps, context, order, seller, facts);
  const amounts = invoiceAmounts(order, seller, nameOf);
  if (typeof amounts === 'string') return amounts;
  const buyerNamedFrom = await deps.limits.buyerNamedFrom(context);
  if (buyerNamedFrom === null) return 'ordering.invoice.limits-missing';
  const sums = { orderTotal: soldFor(order), buyerNamedFrom };
  const named = buyerIsNamed(sums);
  const buyerName = named ? (facts.buyerName ?? (await buyerNameOf(deps, context, order))) : null;
  if (named && buyerName === null) return 'ordering.invoice.buyer-name-missing';
  const zone = await deps.sellerZones.zoneOf(context, seller.sellerId);
  const sellerDetails = await deps.people.sellerOf(context, seller.sellerId, seller.id);
  if (sellerDetails === null) return 'ordering.invoice.seller-details-missing';
  if (kind === 'tax-document' && sellerDetails.taxNumber === null) {
    return 'ordering.invoice.seller-tax-number-missing';
  }
  const parties = { seller: sellerDetails, buyerName };
  return issue(deps, context, task, parties, (sequenceNumber) => {
    const issuedAt = deps.clock.now();
    return {
      ...amounts,
      ...sums,
      id: task.invoiceId,
      orderId: order.id,
      sellerOrderId: seller.id,
      sellerId: seller.sellerId,
      currency: order.total.currency,
      kind,
      sequenceNumber,
      documentNumber: documentNumberOf(sequenceNumber),
      issuedAt,
      issuedOn: issuedAt.toZonedDateTimeISO(zone).toPlainDate(),
      zone,
    };
  });
}

/** The names of the seller's lines as they were at the payment; one that was missing is read now. */
async function itemNames(
  deps: InvoicingDependencies,
  context: CallContext,
  order: OrderState,
  seller: SellerOrder,
  facts: InvoiceFacts,
) {
  const kept = new Map(facts.items.map((item) => [item.orderLineId, item]));
  const missing = order.lines.filter(
    (line) => line.sellerOrderId === seller.id && !kept.has(line.id),
  );
  const now = missing.length === 0 ? null : await deps.labels.unitLabelsOf(context, missing);
  return (line: OrderLine) => kept.get(line.id) ?? now?.get(orderUnitKey(line));
}

/** The unit that takes the number and writes the invoice: both or neither. */
async function issue(
  deps: InvoicingDependencies,
  context: CallContext,
  task: InvoiceTask,
  parties: InvoiceParties,
  invoiceOf: (sequenceNumber: bigint) => Omit<Invoice, 'partiesSealed'>,
): Promise<'issued' | 'already-closed'> {
  const { market } = context;
  const done = await deps.unitOfWork.run<'issued' | 'already-closed', never>(market, async () => {
    // Locks the task: of two workers with the same task the second one finds it closed.
    if (!(await deps.invoices.claimTask(market, task.sellerOrderId))) return ok('already-closed');
    // Cancelled while the facts were read. A later cancel is a refund of an invoiced sale.
    const order = await deps.orders.findById(market, task.orderId);
    const seller = order?.sellerOrders.find((each) => each.id === task.sellerOrderId);
    if (seller === undefined || seller.cancelledAt !== null) {
      await deps.invoices.dropTask(market, task.sellerOrderId);
      return ok('already-closed');
    }
    const partiesSealed = await deps.cipher.seal(market, task.invoiceId, parties);
    const number = await deps.invoices.nextNumber(market, task.sellerId, INVOICE_SERIES);
    await deps.invoices.issue(market, { ...invoiceOf(number), partiesSealed });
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
