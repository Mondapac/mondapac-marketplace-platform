import type { SellerPanelView } from '../../domain/acting-session';

/** What the panel asks for by itself on every page: no page of the seller, so no audit row. */
const SILENT: readonly string[] = [
  'identity/seller/session',
  'sellers/own-zone',
  'settings/seller/list-paging',
  'languages/seller/',
  'lists/seller/',
  'notifications/seller/',
  'catalog/seller/saved-filters',
  'ordering/seller/saved-filters',
];

/** Route patterns, the first match wins: a record's own page stands before its list. */
const VIEWS: readonly (readonly [string, SellerPanelView])[] = [
  ['dashboard/seller/tasks', 'tasks'],
  ['reporting/seller/', 'dashboard'],
  ['ordering/seller/orders/counter', 'orders'],
  ['ordering/seller/orders/waiting', 'orders'],
  ['ordering/seller/orders/:', 'order'],
  ['ordering/seller/orders', 'orders'],
  ['catalog/seller/products/:', 'product'],
  ['catalog/seller/products', 'products'],
  ['catalog/seller/review-standing', 'products'],
  ['catalog/seller/offers/:', 'offer'],
  ['catalog/seller/offers', 'offers'],
  ['pricing/seller/offers/:', 'offer'],
  ['pricing/seller/offer-prices', 'offers'],
  ['inventory/seller/offers/:', 'offer'],
  ['inventory/seller/', 'stock'],
  ['commission-payouts/seller/payouts/:', 'payout'],
  ['commission-payouts/seller/payouts', 'payouts'],
  ['commission-payouts/seller/payout-holds', 'payouts'],
  ['commission-payouts/seller/ledger', 'earnings'],
  ['commission-payouts/seller/disputes', 'earnings'],
  ['commission-payouts/seller/exclusive-commission', 'commission'],
  ['reviews/seller', 'reviews'],
  ['certification/seller/certificates/:', 'certificate'],
  ['certification/seller/certificates', 'certificates'],
  ['certification/seller/certificate-options', 'certificates'],
  ['sellers/store-profile', 'store-profile'],
  ['sellers/store-hours', 'store-hours'],
  ['sellers/store-status', 'store-hours'],
  ['sellers/own-health', 'performance'],
  ['sellers/own-terms-request', 'dashboard'],
  ['sellers/own-buying-status', 'dashboard'],
  ['sellers/own-payout-account-case', 'dashboard'],
  ['sellers/store-settings/order-alerts', 'settings'],
];

/**
 * The page a route belongs to, for the audit row of an acting admin (SEL-08, ADR-0088), or null for
 * what every page asks for by itself. A route nobody named is `other`: it is recorded, never lost.
 */
export function sellerPanelViewOf(route: string): SellerPanelView | null {
  const path = route.replace(/^\/+|\/+$/g, '');
  if (SILENT.some((prefix) => path.startsWith(prefix))) return null;
  return VIEWS.find(([prefix]) => path.startsWith(prefix))?.[1] ?? 'other';
}
