import { err, ok, money } from '@mondapac/shared-kernel';
import type { CallContext, Id, Money, Result, Temporal } from '@mondapac/shared-kernel';
import {
  buyerIsNamed,
  type Invoice,
  type InvoiceKind,
  type InvoiceParties,
} from '../domain/invoice';
import type { OrderState } from '../domain/order';
import { formatSellerOrderReference } from '../domain/order-reference';
import { parseSellerOrderId, sellerOf, type FulfilmentFailure } from './fulfilment-flow';
import type { InvoicingDependencies } from './invoicing-flow';
import { parseOrderId, type ReadFailure } from './read-flow';

// Reading the invoices of an order (tax 3.1). An invoice is shown as it was issued, also while
// invoices are closed: the buyer has it. The document itself says who sold and, on a big order, who
// bought; who may open which name is decided here.

/** One line of an invoice. */
export interface InvoiceLineView {
  readonly position: number;
  readonly productName: string;
  readonly variantLabel: string | null;
  readonly quantity: number;
  readonly unitPrice: Money;
  readonly amount: Money;
  /** The discount that lowers the price; zero without one. */
  readonly discount: Money;
  readonly taxInclusive: boolean;
  readonly taxRateBps: number;
  /** Null on a plain invoice, which shows no tax. */
  readonly tax: Money | null;
  readonly total: Money;
}

export interface InvoiceView {
  readonly invoiceId: Id<'Invoice'>;
  readonly kind: InvoiceKind;
  readonly documentNumber: string;
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  /** The seller order's reference as people see it (`MP-7K3D-9QXA-2`). */
  readonly reference: string;
  readonly issuedAt: Temporal.Instant;
  /** The day on the invoice: the seller's own. */
  readonly issuedOn: Temporal.PlainDate;
  /** Null once the legal retention ended and the names were removed. PERSONAL DATA. */
  readonly seller: InvoiceParties['seller'] | null;
  /**
   * `not-needed`: the order is below the limit. `named`: with the name. `withheld`: the invoice names
   * the buyer, but this reader may not see it. `removed`: the legal retention ended.
   */
  readonly buyer:
    | { readonly state: 'named'; readonly name: string }
    | { readonly state: 'not-needed' | 'withheld' | 'removed'; readonly name: null };
  readonly lines: readonly InvoiceLineView[];
  /** The sum of the lines, tax included. */
  readonly total: Money;
  /** The tax in `total`; null on a plain invoice. */
  readonly tax: Money | null;
  /** The part of `total` that the platform paid for the buyer; zero without one. */
  readonly platformPaid: Money;
  /** What the buyer paid of `total`, by card or with store credit. */
  readonly buyerPaid: Money;
  /** What the buyer paid the platform for the delivery of this seller order: not on this invoice. */
  readonly delivery: Money;
}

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
 * see customers: the same lookup as the order page, whose answer is empty without that key.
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
    .customersOf(context, [accountId])
    .then((customers) => customers.has(accountId))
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
  const read = await deps.unitOfWork.run<{ invoice: Invoice; order: OrderState } | null, never>(
    market,
    async () => {
      const invoice = await deps.invoices.findOfSellerOrder(market, sellerOrderId.value, sellerId);
      const order = invoice === null ? null : await deps.orders.findById(market, invoice.orderId);
      return ok(invoice === null || order === null ? null : { invoice, order });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const found = read.value;
  return ok(found === null ? [] : [await viewOf(deps, context, found.order, found.invoice, false)]);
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
  const read = await deps.unitOfWork.run<
    { readonly order: OrderState; readonly invoices: readonly Invoice[] },
    InvoiceReadFailure
  >(
    context.market,
    async () => {
      const order = await find(orderId.value);
      if (order === null) return err({ code: 'ordering.order-not-found' });
      return ok({ order, invoices: await deps.invoices.listOfOrder(context.market, order.id) });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { order, invoices } = read.value;
  return ok(
    await Promise.all(invoices.map((invoice) => viewOf(deps, context, order, invoice, mayName))),
  );
}

async function viewOf(
  deps: InvoicingDependencies,
  context: CallContext,
  order: OrderState,
  invoice: Invoice,
  mayName: boolean,
): Promise<InvoiceView> {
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
