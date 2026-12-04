import { minorUnitExponent } from '@mondapac/shared-kernel';
import type { Money } from '@mondapac/shared-kernel';
import type { ExportCell } from '../../../platform/list-export';
import type { LabelledAdminOrderView, LabelledSellerOrderDetailView } from '../domain/order-views';

// The CSV of the order exports (admin and seller panels): pure text functions, no I/O. The file is
// data, not a page: headers are English. It holds no customer name, email or address.

export type Cell = ExportCell;

/**
 * Minor units as a plain decimal ("12.50", "-3.00", "1200" for a zero-exponent currency). Written
 * as text with no currency sign, so a spreadsheet reads a number and nothing is lost to rounding.
 */
export function decimalOf(money: Money): string {
  const exponent = minorUnitExponent(money.currency);
  const negative = money.amount < 0n;
  const digits = (negative ? -money.amount : money.amount).toString().padStart(exponent + 1, '0');
  const whole = digits.slice(0, digits.length - exponent);
  const fraction = digits.slice(digits.length - exponent);
  return `${negative ? '-' : ''}${whole}${exponent > 0 ? `.${fraction}` : ''}`;
}

const moneyCell = (value: Money | null): string => (value === null ? '' : decimalOf(value));

export const ADMIN_ORDERS_HEADER: readonly string[] = [
  'Order',
  'Placed',
  'Status',
  'Payment',
  'Currency',
  'Total',
  'Tax',
  'Sellers',
  'Stores',
  'Fulfilment',
  'Paid at',
  'Cancelled at',
];

/**
 * One admin order as a row: the order, never its buyer. The Order column is the reference people
 * see in the list and search by (`MP-7K3D-9QXA`), not the internal id (BUG-F05).
 */
export function adminOrderRow(order: LabelledAdminOrderView): readonly Cell[] {
  const steps = [...new Set(order.sellerOrders.map((seller) => seller.fulfilment))];
  return [
    order.reference,
    order.createdAt.toString(),
    order.status,
    order.paymentState,
    order.total.currency,
    decimalOf(order.total),
    moneyCell(order.tax),
    order.sellerOrders.length,
    order.sellerOrders.map((seller) => seller.storeName ?? '').join('; '),
    steps.join('; '),
    order.confirmedAt?.toString() ?? '',
    order.cancelledAt?.toString() ?? '',
  ];
}

export const SELLER_ORDERS_HEADER: readonly string[] = [
  'Seller order',
  'Order',
  'Paid at',
  'Fulfilment',
  'Delivery method',
  'Items',
  'Currency',
  'Subtotal',
  'Shipping',
  'Tax',
  'Total',
  'Carrier',
  'Tracking reference',
  'Ready at',
  'Shipped at',
  'Delivered at',
];

/**
 * The order's reference from one of its seller orders' (`MP-7K3D-9QXA-2` -> `MP-7K3D-9QXA`): the
 * seller order's is always the order's plus `-` and its place (formatSellerOrderReference).
 */
const orderReferenceOf = (sellerOrderReference: string): string =>
  sellerOrderReference.slice(0, sellerOrderReference.lastIndexOf('-'));

/**
 * One seller order as a row: no buyer name, email, phone or address. The Seller order and Order
 * columns are the references the seller sees in the list (`MP-7K3D-9QXA-2`, `MP-7K3D-9QXA`), not
 * internal ids (BUG-F05).
 */
export function sellerOrderRow(order: LabelledSellerOrderDetailView): readonly Cell[] {
  return [
    order.reference,
    orderReferenceOf(order.reference),
    order.paidAt.toString(),
    order.fulfilment,
    order.deliveryMethod,
    order.lines.reduce((sum, line) => sum + line.quantity, 0),
    order.total.currency,
    decimalOf(order.subtotal),
    decimalOf(order.shipping),
    moneyCell(order.tax),
    decimalOf(order.total),
    order.carrier ?? '',
    order.trackingRef ?? '',
    order.readyAt?.toString() ?? '',
    order.shippedAt?.toString() ?? '',
    order.deliveredAt?.toString() ?? '',
  ];
}
