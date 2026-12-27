import { err, ok, money } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { buyerIsNamed, type Invoice, type InvoiceParties } from '../domain/invoice';
import type { AdjustmentNote } from '../domain/adjustment-note';
import type { AdjustmentNoteView, InvoiceView } from '../domain/invoice-view';
import type { OrderState } from '../domain/order';
import { formatSellerOrderReference } from '../domain/order-reference';
import { parseSellerOrderId, sellerOf, type FulfilmentFailure } from './fulfilment-flow';
import type { InvoicingDependencies } from './invoicing-flow';
import { parseOrderId, type ReadFailure } from './read-flow';

// Reading the invoices of an order (tax 3.1). An invoice is shown as it was issued, also while
// invoices are closed: the buyer has it. The document itself says who sold and, on a big order, who
// bought; who may open which name is decided here.

export type InvoiceReadFailure = ReadFailure;

/** The invoices of the customer's own order; an order without any answers an empty list. */
export async function ownInvoices(
  deps: InvoicingDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  input: { readonly orderId: unknown },
): Promise<Result<readonly InvoiceView[], InvoiceReadFailure>> {
  return invoicesOf(deps, context, input, true, (orderId) =>
    deps.orders.findOwn(context.market, orderId, accountId),
  );
}

/**
 * The invoices of any order of the Market, for an admin. The buyer's name only for an admin who may
 * see customers, also after the buyer erased the account: the invoice is the seller's tax record.
 */
export async function anyInvoices(
  deps: InvoicingDependencies,
  context: CallContext,
  input: { readonly orderId: unknown },
): Promise<Result<readonly InvoiceView[], InvoiceReadFailure>> {
  const orderId = parseOrderId(input?.orderId);
  if (!orderId.ok) return orderId;
  const order = await deps.unitOfWork.run<OrderState | null, never>(
    context.market,
    async () => ok(await deps.orders.findById(context.market, orderId.value)),
    { readOnly: true },
  );
  if (!order.ok || order.value === null) return err({ code: 'ordering.order-not-found' });
  const { accountId } = order.value;
  const mayName = await deps.labels
    .maySeeCustomer(context, accountId)
    // Fail closed: the invoice then says that the name is withheld.
    .catch(() => false);
  return invoicesOf(deps, context, input, mayName, () => Promise.resolve(order.value));
}

/**
 * The invoice of the shop's own seller order, or an empty list: no invoice, an unknown seller order and
 * another shop's look the same. It never holds the buyer's name: a shop knows its customers by code
 * and first name only (owner decision 2026-11-17).
 */
export async function ownSellerInvoices(
  deps: InvoicingDependencies,
  context: CallContext,
  input: { readonly sellerOrderId: unknown },
): Promise<Result<readonly InvoiceView[], FulfilmentFailure>> {
  const sellerId = sellerOf(context);
  if (sellerId === null) return err({ code: 'access.denied' });
  const sellerOrderId = parseSellerOrderId(input?.sellerOrderId);
  if (!sellerOrderId.ok) return sellerOrderId;
  const { market } = context;
  const read = await deps.unitOfWork.run<Found | null, never>(
    market,
    async () => {
      const invoice = await deps.invoices.findOfSellerOrder(market, sellerOrderId.value, sellerId);
      const order = invoice === null ? null : await deps.orders.findById(market, invoice.orderId);
      if (invoice === null || order === null) return ok(null);
      return ok({
        order,
        invoices: [invoice],
        notes: await deps.notes.listOfInvoices(market, [invoice.id]),
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  return ok(read.value === null ? [] : await viewsOf(deps, context, read.value, false));
}

async function invoicesOf(
  deps: InvoicingDependencies,
  context: CallContext,
  input: { readonly orderId: unknown },
  mayName: boolean,
  find: (orderId: Id<'Order'>) => Promise<OrderState | null>,
): Promise<Result<readonly InvoiceView[], InvoiceReadFailure>> {
  const orderId = parseOrderId(input?.orderId);
  if (!orderId.ok) return orderId;
  const read = await deps.unitOfWork.run<Found, InvoiceReadFailure>(
    context.market,
    async () => {
      const order = await find(orderId.value);
      if (order === null) return err({ code: 'ordering.order-not-found' });
      const invoices = await deps.invoices.listOfOrder(context.market, order.id);
      const ids = invoices.map((invoice) => invoice.id);
      return ok({ order, invoices, notes: await deps.notes.listOfInvoices(context.market, ids) });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  return ok(await viewsOf(deps, context, read.value, mayName));
}

interface Found {
  readonly order: OrderState;
  readonly invoices: readonly Invoice[];
  readonly notes: readonly AdjustmentNote[];
}

const viewsOf = (
  deps: InvoicingDependencies,
  context: CallContext,
  { order, invoices, notes }: Found,
  mayName: boolean,
): Promise<readonly InvoiceView[]> =>
  Promise.all(
    invoices.map(async (invoice) => ({
      ...(await viewOf(deps, context, order, invoice, mayName)),
      notes: notes
        .filter((note) => note.invoiceId === invoice.id)
        .map((note) => noteViewOf(invoice, note)),
    })),
  );

async function viewOf(
  deps: InvoicingDependencies,
  context: CallContext,
  order: OrderState,
  invoice: Invoice,
  mayName: boolean,
): Promise<Omit<InvoiceView, 'notes'>> {
  const parties = await deps.cipher.open(context.market, invoice.id, invoice.partiesSealed);
  const of = (amount: bigint) => money(amount, invoice.currency);
  const shown = (tax: bigint) => (invoice.kind === 'tax-document' ? of(tax) : null);
  const seller = order.sellerOrders.find((each) => each.id === invoice.sellerOrderId)!;
  const buyerPaid = invoice.gross - invoice.platformPaid;
  return {
    invoiceId: invoice.id,
    kind: invoice.kind,
    documentNumber: invoice.documentNumber,
    orderId: invoice.orderId,
    sellerOrderId: invoice.sellerOrderId,
    sellerId: invoice.sellerId,
    reference: formatSellerOrderReference(order.reference, seller.position),
    issuedAt: invoice.issuedAt,
    issuedOn: invoice.issuedOn,
    seller: parties?.seller ?? null,
    buyer: buyerOf(invoice, parties, mayName),
    lines: invoice.lines.map((line) => ({
      position: line.position,
      productName: line.productName,
      variantLabel: line.variantLabel,
      quantity: line.quantity,
      unitPrice: of(line.unit),
      amount: of(line.amount),
      discount: of(line.discount),
      taxInclusive: line.taxInclusive,
      taxRateBps: line.taxRateBps,
      tax: shown(line.tax),
      total: of(line.gross),
    })),
    total: of(invoice.gross),
    tax: shown(invoice.tax),
    platformPaid: of(invoice.platformPaid),
    buyerPaid: of(buyerPaid),
    delivery: of(seller.total - buyerPaid),
  };
}

function noteViewOf(invoice: Invoice, note: AdjustmentNote): AdjustmentNoteView {
  const of = (amount: bigint) => money(amount, invoice.currency);
  const shown = (tax: bigint) => (invoice.kind === 'tax-document' ? of(tax) : null);
  return {
    noteId: note.id,
    refundId: note.refundId,
    documentNumber: note.documentNumber,
    issuedAt: note.issuedAt,
    issuedOn: note.issuedOn,
    lines: note.lines.map((line) => {
      // The foreign key of the note's line says that the invoice has it.
      const invoiced = invoice.lines.find((each) => each.orderLineId === line.orderLineId)!;
      return {
        position: invoiced.position,
        productName: invoiced.productName,
        variantLabel: invoiced.variantLabel,
        quantity: line.quantity,
        taxRateBps: invoiced.taxRateBps,
        tax: shown(line.tax),
        total: of(line.gross),
      };
    }),
    total: of(note.gross),
    tax: shown(note.tax),
    platformPaid: of(note.platformPaid),
    buyerRefunded: of(note.gross - note.platformPaid),
    delivery: of(note.delivery),
  };
}

function buyerOf(
  invoice: Invoice,
  parties: InvoiceParties | null,
  mayName: boolean,
): InvoiceView['buyer'] {
  if (!buyerIsNamed(invoice)) return { state: 'not-needed', name: null };
  if (!mayName) return { state: 'withheld', name: null };
  const name = parties?.buyerName ?? null;
  return name === null ? { state: 'removed', name: null } : { state: 'named', name };
}
