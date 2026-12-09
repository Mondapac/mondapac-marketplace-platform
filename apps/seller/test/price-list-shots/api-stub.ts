// The page's API client for the price list shots: `?s=` picks what the read answers.
const scenario = new URLSearchParams(globalThis.location.search).get('s') ?? 'result';
const product = (name: string) => ({
  productId: 'p',
  productCode: 'P1',
  name,
  brandName: null,
  categoryName: 'Rice',
  alreadySelling: false,
});
const row = (line: number, name: string, extra: Record<string, unknown>) => ({
  line,
  barcode: null,
  sku: null,
  name,
  size: '5 kg',
  brand: null,
  priceMinor: '1990',
  stock: 40,
  current: null,
  ...extra,
});
const result = {
  header: ['SKU', 'Name', 'Size', 'Price', 'Stock'],
  hasHeader: true,
  mappingGuessed: true,
  currency: 'AUD',
  rows: [
    row(2, 'Basmati rice', {
      sku: 'RICE-5',
      match: { status: 'already-selling', by: 'sku', offerId: 'o1' },
      current: { state: 'ready', variantId: 'v', priceNowMinor: '1850', stockNow: 3 },
    }),
    row(3, 'Jasmine rice', {
      sku: 'RICE-J',
      match: { status: 'already-selling', by: 'sku', offerId: 'o2' },
      current: { state: 'ready', variantId: 'v', priceNowMinor: '1990', stockNow: 40 },
    }),
    row(4, 'Tahini', {
      sku: 'TAH-1',
      match: { status: 'already-selling', by: 'sku', offerId: 'o3' },
      current: { state: 'several-variants', variantId: null, priceNowMinor: null, stockNow: null },
    }),
    row(5, 'Lamb shoulder', {
      barcode: '9300675024235',
      match: { status: 'matched', by: 'barcode', product: product('Lamb shoulder 1 kg') },
    }),
    row(6, 'Sumac', { match: { status: 'likely', product: product('Sumac 100 g') } }),
    row(7, 'Dates', {
      match: { status: 'pick-one', candidates: [product('Medjool'), product('Deglet')], total: 2 },
    }),
    row(8, 'Pork sausage', { match: { status: 'cant-sell', reason: 'not-your-categories' } }),
    row(9, 'Unknown goods', { match: { status: 'not-on-platform' } }),
  ],
  skipped: [{ line: 10, reason: 'price-list.row-bad-price' }],
  counts: {
    'already-selling': 3,
    matched: 1,
    likely: 1,
    'pick-one': 1,
    'cant-sell': 1,
    'not-on-platform': 1,
  },
  changeSet: {
    id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    kind: 'price-list',
    expiresAt: '2026-12-09T10:30:00Z',
    rows: 2,
    unchanged: 0,
    withheld: 0,
    outOfRange: 0,
  },
  changeSetNotice: null,
};
export function callApi(method: string) {
  if (method === 'POST') {
    return Promise.resolve(
      scenario === 'error'
        ? {
            ok: false,
            failure: { status: 429, code: 'request.throttled', details: { retryAfterSeconds: 90 } },
          }
        : { ok: true, status: 200, body: result },
    );
  }
  return Promise.resolve({ ok: true, status: 200, body: null });
}
