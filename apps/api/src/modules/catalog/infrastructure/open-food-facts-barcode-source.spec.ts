import {
  OPEN_FOOD_FACTS_MAX_BYTES,
  OpenFoodFactsBarcodeSource,
  type BarcodeFetch,
} from './open-food-facts-barcode-source';

const UA = 'Mondapac-test/1.0 (ops contact)';
const GTIN = '9300633603205';

describe('Open Food Facts barcode source', () => {
  let calls: { url: string; init: Parameters<BarcodeFetch>[1] }[];
  const source = (respond: () => Promise<Response>, userAgent: string | null = UA) =>
    new OpenFoodFactsBarcodeSource(userAgent, (url, init) => {
      calls.push({ url, init });
      return respond();
    });
  const json = (body: unknown, status = 200) =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));

  beforeEach(() => {
    calls = [];
  });

  it('asks the fixed host for the GTIN and the read fields only, with the stack User-Agent', async () => {
    const product = { allergens_tags: ['en:milk'] };
    const answer = await source(() => json({ status: 'success', product })).lookup(GTIN, 5000);
    expect(answer).toEqual({ ok: true, product });
    expect(calls).toHaveLength(1);
    const url = new URL(calls[0]!.url);
    expect(url.origin).toBe('https://world.openfoodfacts.org');
    expect(url.pathname).toBe(`/api/v3/product/${GTIN}`);
    expect(url.searchParams.get('product_type')).toBe('food');
    expect(url.searchParams.get('fields')?.split(',')).toEqual([
      'allergens_tags',
      'traces_tags',
      'nutriments',
      'ingredients_text',
      'ingredients_text_en',
      'product_quantity_unit',
      'serving_quantity',
    ]);
    expect(calls[0]!.init).toMatchObject({
      method: 'GET',
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      redirect: 'manual',
    });
    // No cookie, no authorization, nothing of the seller.
    expect(Object.keys(calls[0]!.init.headers).sort()).toEqual(['Accept', 'User-Agent']);
  });

  it('is not configured without a User-Agent and then never calls out', async () => {
    const unset = source(() => json({}), null);
    expect(unset.configured()).toBe(false);
    expect(await unset.lookup(GTIN, 5000)).toEqual({ ok: false, failure: 'not-configured' });
    expect(calls).toHaveLength(0);
  });

  it('never builds a URL from something that is not digits', async () => {
    expect(await source(() => json({})).lookup('../../admin', 5000)).toEqual({
      ok: false,
      failure: 'not-found',
    });
    expect(calls).toHaveLength(0);
  });

  it.each([
    ['a 404', () => json({ status: 'failure' }, 404), 'not-found'],
    ['a redirect to another product type', () => json({}, 302), 'not-found'],
    ['a failure status', () => json({ status: 'failure', product: null }), 'not-found'],
    ['no product', () => json({ status: 'success' }), 'not-found'],
    ['a 500', () => json({}, 500), 'unavailable'],
    ['a 429', () => json({}, 429), 'unavailable'],
    ['not JSON', () => Promise.resolve(new Response('<html>')), 'unavailable'],
    ['a network error', () => Promise.reject(new TypeError('fetch failed')), 'unavailable'],
    [
      'an answer over the size bound',
      () => Promise.resolve(new Response('x'.repeat(OPEN_FOOD_FACTS_MAX_BYTES + 1))),
      'unavailable',
    ],
  ])('answers %s as %s', async (_label, respond, failure) => {
    expect(await source(respond).lookup(GTIN, 5000)).toEqual({ ok: false, failure });
  });

  it('answers a database that takes longer than the timeout as timeout', async () => {
    const slow = new OpenFoodFactsBarcodeSource(
      UA,
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    expect(await slow.lookup(GTIN, 20)).toEqual({ ok: false, failure: 'timeout' });
  });
});
