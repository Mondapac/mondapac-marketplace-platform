// The API the bulk edit review page talks to, answered in the browser for the screenshots: a set of
// 10% more on six Offers, one of them with two sizes and one a 30% jump (set by hand).
const scenario = new URLSearchParams(globalThis.location.search).get('s') ?? 'review';
const id = (n: number, tail: string) =>
  `0190a000-0000-7000-8000-${tail}${String(n).padStart(4, '0')}`;
const SOURCE = id(1, '0000000c');
const NAMES = [
  'Basmati rice 5 kg',
  'Medjool dates 1 kg',
  'Saffron 2 g',
  'Olive oil 4 L',
  'Chickpeas 800 g',
  'Black tea 500 g',
];
const PRICES = ['1990', '1450', '2400', '3600', '320', '890'];
const stock = scenario === 'stock';
const rows = NAMES.flatMap((_, i) => {
  const before = Number(PRICES[i]);
  const after = i === 2 ? Math.round(before * 1.3) : Math.round(before * 1.1);
  const variants = i === 0 ? [1, 2] : [1];
  return variants.map((v) =>
    stock
      ? {
          rowNo: i * 2 + v,
          target: {
            kind: 'offer-stock',
            offerId: id(i + 1, '0000000a'),
            variantId: id(i * 10 + v, '0000000b'),
            sourceId: SOURCE,
          },
          before: { count: i + 2 },
          after: { count: 0 },
          baseVersion: 7,
          sourceLine: null,
          used: false,
        }
      : {
          rowNo: i * 2 + v,
          target: {
            kind: 'offer-price',
            offerId: id(i + 1, '0000000a'),
            variantId: id(i * 10 + v, '0000000b'),
          },
          before: { amount: String(before * v), currency: 'AUD' },
          after: { amount: String(after * v), currency: 'AUD' },
          baseVersion: 3,
          sourceLine: null,
          used: false,
        },
  );
});
const set = {
  id: '0190a000-0000-7000-8000-00000000d001',
  kind: 'bulk-edit',
  state: scenario === 'gone' ? 'expired' : 'live',
  createdAt: '2026-12-09T10:00:00Z',
  expiresAt: scenario === 'expired' ? '2000-01-01T00:00:00Z' : '2099-12-09T10:30:00Z',
  rows,
};
const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, body });
export function callApi(method: string, path: string, body?: unknown) {
  if (method === 'GET' && path.includes('/change-sets/')) return ok(set);
  if (method === 'GET' && path.startsWith('catalog/seller/offers?')) {
    return ok({
      items: NAMES.map((name, i) => ({
        offerId: id(i + 1, '0000000a'),
        product: { name, productCode: `P${i}` },
      })),
    });
  }
  if (method === 'GET' && path.endsWith('/sell-units')) {
    return ok({
      productScope: 'PLATFORM',
      sellerSku: 'RICE',
      units: [1, 2].map((v) => ({
        variantId: id(v, '0000000b'),
        variantNo: v,
        variantCode: `V${v}`,
        state: 'published',
        label: v === 1 ? '5 kg' : '10 kg',
        selling: true,
        variantSku: null,
        displaySku: `RICE-${v}`,
      })),
    });
  }
  if (method === 'POST' && path.endsWith('/regular-price-previews')) {
    const lines = (body as { lines: { offerId: string; variantId: string; amount: string }[] })
      .lines;
    return ok({
      lines: lines.map((line) => ({
        ...line,
        outcome: line.offerId === id(3, '0000000a') ? 'held' : 'accepted',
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
