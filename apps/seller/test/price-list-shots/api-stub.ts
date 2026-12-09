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
const OFFER = '0190a000-0000-7000-8000-0000000000a2';
const VARIANT = '0190a000-0000-7000-8000-0000000000b2';
const SOURCE = '0190a000-0000-7000-8000-0000000000c2';
// The change set of the read (PR 7): line 2's price 18.50 -> 19.90 and stock 3 -> 40.
const set = {
  id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  kind: 'price-list',
  state: 'live',
  createdAt: '2026-12-09T10:00:00Z',
  // Far ahead: the page stops staging an expired set.
  expiresAt: '2099-12-09T10:30:00Z',
  rows: [
    {
      rowNo: 1,
      target: { kind: 'offer-price', offerId: OFFER, variantId: VARIANT },
      before: { amount: '1850', currency: 'AUD' },
      after: { amount: '1990', currency: 'AUD' },
      baseVersion: 3,
      sourceLine: 2,
      used: false,
    },
    {
      rowNo: 2,
      target: { kind: 'offer-stock', offerId: OFFER, variantId: VARIANT, sourceId: SOURCE },
      before: { count: 3 },
      after: { count: 40 },
      baseVersion: 11,
      sourceLine: 2,
      used: false,
    },
  ],
};
// A picture read into a table (phase 4): a misread price the seller is to correct (19.O0), a
// supplier code in a name cell, and an empty row left out by the server.
const photo = {
  header: ['Name', 'Size', 'Price', 'Stock'],
  hasHeader: true,
  rows: [
    { line: 2, cells: ['Basmati rice', '5 kg', '19.90', '40'] },
    { line: 3, cells: ['Jasmine rice', '5 kg', '19.O0', '12'] },
    { line: 4, cells: ['Tahini', '450 g', '6.50', '30'] },
    { line: 5, cells: ['Lamb shoulder', '1 kg', '24.00', '8'] },
  ],
  mediaType: 'image/png',
  pages: 1,
  maxRows: 50,
};
const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, body });
export function callApi(method: string, path: string, body?: unknown) {
  if (method === 'GET' && path === 'assistant/own/seller-assistant') {
    return ok({
      state: 'available',
      usage: null,
      features: ['price-list', 'photo-pdf'],
      retentionDays: 30,
    });
  }
  if (method === 'POST' && path.endsWith('/price-files')) {
    return scenario === 'photo-refused'
      ? Promise.resolve({ ok: false, failure: { status: 422, code: 'file.password-protected' } })
      : ok(photo);
  }
  if (method === 'POST' && path.endsWith('/price-lists')) {
    return scenario === 'error'
      ? Promise.resolve({
          ok: false,
          failure: { status: 429, code: 'request.throttled', details: { retryAfterSeconds: 90 } },
        })
      : ok(result);
  }
  if (method === 'GET' && path.includes('/change-sets/')) {
    return ok(scenario === 'expired' ? { ...set, expiresAt: '2000-01-01T00:00:00Z' } : set);
  }
  if (method === 'POST' && path.endsWith('/regular-price-previews')) {
    const lines = (body as { lines: { offerId: string; variantId: string; amount: string }[] })
      .lines;
    return ok({
      lines: lines.map((line) => ({
        offerId: line.offerId,
        variantId: line.variantId,
        // A price more than 20% from the one now waits for review (as rule R4 would say).
        outcome: Number(line.amount) > 2200 ? 'held' : 'accepted',
        code: null,
        seriesVersion: 3,
      })),
    });
  }
  if (method === 'PUT' && path.endsWith('/regular-price')) {
    return ok({ status: 'accepted', seriesVersion: 4, recordId: null, effectiveFrom: null });
  }
  if (method === 'PUT') return ok({ version: 12 });
  return ok(null);
}
