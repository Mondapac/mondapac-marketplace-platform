import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { InvoicesList } from '../../src/sales/invoices/invoices-list.tsx';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const money = (amount: string) => ({ amount, currency: 'AUD' });
const NOW = Date.parse('2026-12-04T03:00:00.000Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const STORES = ['Al Noor Butchery', 'Sunrise Dates', 'Brisbane Halal Meats', 'Cedar Lane Grocers'];
const CUSTOMERS = ['Amira Haddad', 'Omar Khalil', 'Layla Nasser'];

const doc = (order: number, part: number, kind: string, over: Record<string, unknown> = {}) => {
  const credit = kind === 'credit-note';
  return {
    kind,
    documentId: id(credit ? 900 + order : 100 + order * 10 + part),
    documentNumber: null,
    orderId: id(200 + order),
    sellerOrderId: id(100 + order * 10 + part),
    reference: `MP-7K3D-9Q0${order}-${part}`,
    sellerId: id(300 + part),
    storeName: STORES[(order + part) % 4],
    accountId: id(400 + order),
    customer: { displayName: CUSTOMERS[order % 3], email: `c${order}@example.com` },
    issuedAt: ago(200 + order * 90 + part * 3),
    total: money(String(4000 + order * 730 + part * 250)),
    tax: money('364'),
    shipping: money('990'),
    refundId: credit ? id(800 + order) : null,
    refundReason: credit ? 'damaged' : null,
    actions: credit ? ['view-order'] : ['view-order', 'download-order-document'],
    ...over,
  };
};
const CONFIRMATIONS = [
  doc(1, 1, 'order-confirmation'),
  doc(1, 2, 'order-confirmation'),
  doc(2, 1, 'order-confirmation'),
  doc(3, 1, 'order-confirmation'),
  doc(3, 2, 'order-confirmation'),
  doc(3, 3, 'order-confirmation'),
];
const NOTES = [doc(1, 2, 'credit-note'), doc(3, 1, 'credit-note')];
const COUNTS = { orderConfirmations: 6, creditNotes: 2 };
const byOrder = new URLSearchParams(location.search).get('view') !== 'table';
try {
  window.localStorage.setItem('mp:admin:AU:acc-1:invoices-view', byOrder ? 'orders' : 'documents');
} catch {
  // not stored
}
window.fetch = ((input: string) => {
  const url = new URL(input, 'http://x');
  const path = url.pathname.replace(/^\/api\//, '');
  if (path.startsWith('lists/admin/saved-filters')) {
    return Promise.resolve(new Response('{}', { status: 404 }));
  }
  const credit = url.searchParams.get('kind') === 'credit-note';
  const wanted = url.searchParams.get('orderIds')?.split(',');
  let rows = credit ? NOTES : CONFIRMATIONS;
  if (wanted) rows = rows.filter((row) => wanted.includes(row.orderId));
  const body = {
    documents: rows,
    counts: COUNTS,
    total: rows.length,
    page: 1,
    pageSize: 25,
    nextCursor: null,
    searchCapped: false,
    searchScope: null,
  };
  return Promise.resolve(
    new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }),
  );
}) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      <h1 className="mb-4 text-2xl font-semibold">{messages.invoices.title}</h1>
      <InvoicesList
        paging="pages"
        accountId="acc-1"
        marketId="AU"
        csrfToken="tok"
        zone="Australia/Brisbane"
      />
    </main>
  </NextIntlClientProvider>,
);
