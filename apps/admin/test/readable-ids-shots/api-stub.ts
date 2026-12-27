// The panel's API client, answered from fixtures: the offer review queue and nothing else.
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const items = [
  ['Olive oil, 1 L', 'OIL-1'],
  ['Medjool dates, 500 g', 'DTS-5'],
  ['Lamb shoulder, 1 kg', 'LMB-1'],
].map(([name, sku], n) => ({
  kind: 'offer-first-publication',
  offerId: id(100 + n),
  version: 1,
  sellerId: id(900 + n),
  productId: id(200 + n),
  product: { productCode: `P${n}`, typeCode: 'grocery', name },
  sellerSku: sku,
  conditionCode: 'new',
  description: { 'en-AU': 'x', ar: '' },
  handling: 'SEALED_ORIGINAL',
  submittedAt: '2026-12-03T01:00:00.000Z',
  actions: ['approve', 'request-changes'],
}));

export function callApi(_method: string, path: string) {
  if (path.startsWith('catalog/admin/review-queue')) {
    return Promise.resolve({
      ok: true,
      status: 200,
      body: {
        items,
        nextAfterId: null,
        total: items.length,
        totals: { 'product-revision': 0, 'offer-first-publication': items.length },
      },
    });
  }
  // The orders of the payout have their own screens (payouts-shots).
  if (path.startsWith('commission-payouts/admin/payouts/')) {
    return Promise.resolve({ ok: false, failure: { status: 503, code: 'unavailable' } });
  }
  return Promise.resolve({ ok: true, status: 200, body: { items: [] } });
}
