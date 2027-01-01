import type { ExportCell } from '../../../platform/list-export';
import type { DeliveryCostRow } from '../domain/admin-delivery-cost-list';
import type { DocumentListRow } from '../domain/admin-document-list';
import type { RefundListRow } from '../domain/admin-refund-list';
import type { ShipmentListRow } from '../domain/admin-shipment-list';
import type { OrderCustomerView } from '../domain/order-views';
import { moneyCells, moneyHeaders, zonedText, type ExportColumnSpec } from './sales-list-export';

// The columns of the three Sales list exports (Reza's spec 1.8, 2.8, 3.8). Each key is the
// column's key in the page's column picker; a key stands for one column on screen and may write
// more than one in the file (a money value and its currency, a store and its seller id). Headers
// are English (the file is data). Codes (stage, state, reason, ...) are written as the API's
// codes; ids in full; an empty value is an empty cell.

type Column<Row> = ExportColumnSpec<Row>;

const text = (value: string | null): ExportCell => value ?? '';

/** Customer name and email: empty unless the admin may see customers (the list leaves it null). */
const customerCells = (customer: OrderCustomerView | null): readonly ExportCell[] => [
  text(customer?.displayName ?? null),
  text(customer?.email ?? null),
];

const storeColumn = <
  Row extends { storeName: string | null; sellerId: string },
>(): Column<Row> => ({
  key: 'store',
  fixed: false,
  headers: ['Store', 'Seller ID'],
  cells: (row) => [text(row.storeName), row.sellerId],
});

const customerColumn = <Row extends { customer: OrderCustomerView | null }>(): Column<Row> => ({
  key: 'customer',
  fixed: false,
  headers: ['Customer', 'Customer email'],
  cells: (row) => customerCells(row.customer),
});

/** Shipments (spec 1.8): fixed Order and Stage, then the picker's columns. */
export const SHIPMENT_EXPORT_COLUMNS: readonly Column<ShipmentListRow>[] = [
  { key: 'order', fixed: true, headers: ['Order ID'], cells: (row) => [row.orderId] },
  {
    key: 'sellerOrderId',
    fixed: false,
    headers: ['Seller order ID'],
    cells: (row) => [row.sellerOrderId],
  },
  {
    key: 'stage',
    fixed: true,
    headers: ['Stage', 'Delivery problem'],
    cells: (row) => [row.stage, text(row.deliveryAttention)],
  },
  storeColumn(),
  customerColumn(),
  {
    key: 'paid',
    fixed: false,
    headers: ['Paid'],
    cells: (row, at) => [zonedText(row.paidAt, at.zone)],
  },
  {
    key: 'delivery',
    fixed: false,
    headers: ['Delivery method', 'Window start', 'Window end'],
    cells: (row, at) => [
      row.deliveryMethod,
      zonedText(row.deliveryWindow?.start ?? null, at.zone),
      zonedText(row.deliveryWindow?.end ?? null, at.zone),
    ],
  },
  {
    key: 'carrier',
    fixed: false,
    headers: ['Carrier', 'Tracking reference'],
    cells: (row) => [text(row.carrier), text(row.trackingRef)],
  },
  {
    // Advisory, from shipping: empty when the order has no carrier booking or the admin may not
    // see carrier delivery. The status code is of a safe shape only (SHOWN_CARRIER_STATUS).
    key: 'carrierProgress',
    fixed: false,
    headers: ['Carrier progress', 'Carrier status', 'Carrier updated', 'New expected time'],
    cells: (row, at) => [
      text(row.carrierProgress?.progress ?? null),
      text(row.carrierProgress?.carrierStatus ?? null),
      zonedText(row.carrierProgress?.updatedAt ?? null, at.zone),
      zonedText(row.carrierProgress?.delay?.estimatedArrivalAt ?? null, at.zone),
    ],
  },
  { key: 'fleet', fixed: false, headers: ['Fleet'], cells: (row) => [text(row.fleet)] },
  {
    // Seller accept flow: the seller's deadline to answer and when it accepted.
    key: 'acceptBy',
    fixed: false,
    headers: ['Accept by', 'Accepted'],
    cells: (row, at) => [zonedText(row.acceptBy, at.zone), zonedText(row.acceptedAt, at.zone)],
  },
  {
    key: 'ready',
    fixed: false,
    headers: ['Ready'],
    cells: (row, at) => [zonedText(row.readyAt, at.zone)],
  },
  {
    // A ready pickup waiting for its buyer: when the platform cancels it if not collected.
    key: 'collectBy',
    fixed: false,
    headers: ['Collect by'],
    cells: (row, at) => [zonedText(row.collectBy, at.zone)],
  },
  {
    key: 'shipped',
    fixed: false,
    headers: ['Shipped'],
    cells: (row, at) => [zonedText(row.shippedAt, at.zone)],
  },
  {
    key: 'delivered',
    fixed: false,
    headers: ['Delivered'],
    cells: (row, at) => [zonedText(row.deliveredAt, at.zone)],
  },
  {
    // Who cancelled it before shipping, and the seller's reason for a reject (codes).
    key: 'cancellation',
    fixed: false,
    headers: ['Cancelled', 'Cancelled by', 'Reject reason'],
    cells: (row, at) => [
      zonedText(row.cancelledAt, at.zone),
      text(row.cancelKind),
      text(row.rejectReason),
    ],
  },
  {
    key: 'shipping',
    fixed: false,
    headers: moneyHeaders('Delivery fee (incl. tax)'),
    cells: (row) => moneyCells(row.shipping),
  },
  {
    key: 'total',
    fixed: false,
    headers: moneyHeaders('Total (incl. tax)'),
    cells: (row) => moneyCells(row.total),
  },
  {
    key: 'refunded',
    fixed: false,
    headers: moneyHeaders('Refunded (incl. tax)'),
    cells: (row) => moneyCells(row.refunded),
  },
];

/** Refunds (spec 2.8): fixed Order and State, then the picker's columns. */
export const REFUND_EXPORT_COLUMNS: readonly Column<RefundListRow>[] = [
  { key: 'refundId', fixed: false, headers: ['Refund ID'], cells: (row) => [row.refundId] },
  { key: 'order', fixed: true, headers: ['Order ID'], cells: (row) => [row.orderId] },
  {
    key: 'sellerOrderId',
    fixed: false,
    headers: ['Seller order ID'],
    cells: (row) => [row.sellerOrderId],
  },
  { key: 'state', fixed: true, headers: ['State'], cells: (row) => [row.state] },
  {
    key: 'amount',
    fixed: false,
    headers: moneyHeaders('Amount (incl. tax)'),
    cells: (row) => moneyCells(row.gross),
  },
  { key: 'tax', fixed: false, headers: moneyHeaders('Tax'), cells: (row) => moneyCells(row.tax) },
  {
    key: 'shipping',
    fixed: false,
    headers: moneyHeaders('Delivery part (incl. tax)'),
    cells: (row) => moneyCells(row.shippingGross),
  },
  { key: 'reason', fixed: false, headers: ['Reason'], cells: (row) => [row.reason] },
  { key: 'actor', fixed: false, headers: ['Requested by'], cells: (row) => [row.actor] },
  {
    key: 'lossBearer',
    fixed: false,
    headers: ['Loss borne by', 'Loss reason'],
    cells: (row) => [row.lossBearer, text(row.lossReasonCode)],
  },
  storeColumn(),
  customerColumn(),
  {
    key: 'requested',
    fixed: false,
    headers: ['Requested'],
    cells: (row, at) => [zonedText(row.requestedAt, at.zone)],
  },
  {
    key: 'settled',
    fixed: false,
    headers: ['Settled'],
    cells: (row, at) => [zonedText(row.settledAt, at.zone)],
  },
  {
    key: 'ledger',
    fixed: false,
    headers: ['Seller ledger recorded'],
    cells: (row, at) => [zonedText(row.ledgerRecordedAt, at.zone)],
  },
  {
    key: 'stripeRefundId',
    fixed: false,
    headers: ['Stripe refund ID'],
    cells: (row) => [text(row.stripeRefundId)],
  },
  {
    key: 'creditNote',
    fixed: false,
    headers: ['Credit note ID'],
    cells: (row) => [text(row.creditNoteId)],
  },
];

/** Columns only the credit notes tab has (spec 3.3); the confirmations file skips them. */
export const CREDIT_NOTE_ONLY_COLUMNS: ReadonlySet<string> = new Set([
  'documentId',
  'refundId',
  'reason',
]);
/** Columns only the confirmations tab has (tax 3.1); the credit notes file skips them. */
export const CONFIRMATION_ONLY_COLUMNS: ReadonlySet<string> = new Set(['documentNumber']);

const shared: readonly Column<DocumentListRow>[] = [
  { key: 'order', fixed: true, headers: ['Order ID'], cells: (row) => [row.orderId] },
  {
    key: 'sellerOrderId',
    fixed: false,
    headers: ['Seller order ID'],
    cells: (row) => [row.sellerOrderId],
  },
];

const people: readonly Column<DocumentListRow>[] = [
  storeColumn(),
  customerColumn(),
  {
    key: 'issued',
    fixed: false,
    headers: ['Issued'],
    cells: (row, at) => [zonedText(row.issuedAt, at.zone)],
  },
  {
    key: 'total',
    fixed: false,
    headers: moneyHeaders('Total (incl. tax)'),
    cells: (row) => moneyCells(row.total),
  },
  { key: 'tax', fixed: false, headers: moneyHeaders('Tax'), cells: (row) => moneyCells(row.tax) },
  {
    key: 'shipping',
    fixed: false,
    headers: moneyHeaders('Delivery (incl. tax)'),
    cells: (row) => moneyCells(row.shipping),
  },
];

/**
 * Invoices, order confirmations tab (spec 3.8), with the number of the invoice issued beside each.
 * The credit-note-only keys are accepted and skipped, as the page skips them on this tab.
 */
export const CONFIRMATION_EXPORT_COLUMNS: readonly Column<DocumentListRow>[] = [
  ...shared,
  {
    key: 'documentNumber',
    fixed: false,
    headers: ['Invoice number'],
    cells: (row) => [text(row.documentNumber)],
  },
  ...people,
];

/** Invoices, credit notes tab (spec 3.8): the credit note, its refund and reason first. */
export const CREDIT_NOTE_EXPORT_COLUMNS: readonly Column<DocumentListRow>[] = [
  {
    key: 'documentId',
    fixed: false,
    headers: ['Credit note ID'],
    cells: (row) => [row.documentId],
  },
  {
    key: 'refundId',
    fixed: false,
    headers: ['Refund ID'],
    cells: (row) => [text(row.refundId)],
  },
  ...shared,
  {
    key: 'reason',
    fixed: false,
    headers: ['Reason'],
    cells: (row) => [text(row.refundReason)],
  },
  ...people,
];

/** Delivery costs: fixed Order and Stage, then the picker's columns. */
export const DELIVERY_COST_EXPORT_COLUMNS: readonly Column<DeliveryCostRow>[] = [
  { key: 'order', fixed: true, headers: ['Order ID'], cells: (row) => [row.orderId] },
  {
    key: 'sellerOrderId',
    fixed: false,
    headers: ['Seller order ID'],
    cells: (row) => [row.sellerOrderId],
  },
  { key: 'stage', fixed: true, headers: ['Stage'], cells: (row) => [row.stage] },
  storeColumn(),
  customerColumn(),
  {
    key: 'paid',
    fixed: false,
    headers: ['Paid'],
    cells: (row, at) => [zonedText(row.paidAt, at.zone)],
  },
  {
    key: 'delivery',
    fixed: false,
    headers: ['Delivery method'],
    cells: (row) => [row.deliveryMethod],
  },
  { key: 'fleet', fixed: false, headers: ['Fleet quoted'], cells: (row) => [row.fleet] },
  {
    key: 'fleetPrice',
    fixed: false,
    headers: moneyHeaders('Fleet price'),
    cells: (row) => moneyCells(row.fleetPrice),
  },
  {
    key: 'margin',
    fixed: false,
    headers: moneyHeaders('Margin'),
    cells: (row) => moneyCells(row.margin),
  },
  {
    key: 'buyerPaid',
    fixed: false,
    headers: moneyHeaders('Buyer paid (incl. tax)'),
    cells: (row) => moneyCells(row.buyerPaid),
  },
  {
    // Advisory, from shipping: empty without shipping.carrier-delivery.view, and when nothing
    // beyond the quote was paid.
    key: 'fallback',
    fixed: false,
    headers: ['Fallback fleet', ...moneyHeaders('Fallback fleet price')],
    cells: (row) => [
      text(row.extra?.fallbackFleet ?? null),
      ...moneyCells(row.extra?.bookedPrice ?? null),
    ],
  },
  {
    key: 'absorbed',
    fixed: false,
    headers: moneyHeaders('Absorbed by platform'),
    cells: (row) => moneyCells(row.extra?.absorbed ?? null),
  },
  {
    key: 'fees',
    fixed: false,
    headers: moneyHeaders('Fleet fees paid'),
    cells: (row) => moneyCells(row.extra?.feesPaid ?? null),
  },
  {
    key: 'net',
    fixed: false,
    headers: moneyHeaders('Net (buyer paid less courier cost)'),
    cells: (row) => moneyCells(row.net),
  },
  {
    key: 'overCap',
    fixed: false,
    headers: ['Over cap'],
    cells: (row) => [row.costOverCap || row.extra?.overCap === true ? 'yes' : 'no'],
  },
];
