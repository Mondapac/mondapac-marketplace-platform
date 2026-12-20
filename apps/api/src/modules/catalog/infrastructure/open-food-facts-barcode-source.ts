import type { BarcodeLookupAnswer, FoodBarcodeSource } from '../application/ports/food-barcode';

/** The one host the lookup asks: fixed in code, never configured or built from input. */
export const OPEN_FOOD_FACTS_ORIGIN = 'https://world.openfoodfacts.org';

/** Only the fields the draft reads are asked for; the rest of the record never arrives. */
export const OPEN_FOOD_FACTS_FIELDS = [
  'allergens_tags',
  'traces_tags',
  'nutriments',
  'ingredients_text',
  'ingredients_text_en',
  'product_quantity_unit',
  'serving_quantity',
] as const;

/** A record of these fields is a few KiB; a longer answer is not the one asked for. */
export const OPEN_FOOD_FACTS_MAX_BYTES = 256 * 1024;

export type BarcodeFetch = (
  url: string,
  init: {
    readonly method: 'GET';
    readonly headers: Readonly<Record<string, string>>;
    readonly redirect: 'manual';
    readonly signal: AbortSignal;
  },
) => Promise<Response>;

/** The body as text, or null when it is longer than `max` bytes (reading stops there). */
async function boundedText(response: Response, max: number): Promise<string | null> {
  if (response.body === null) return '';
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * {@link FoodBarcodeSource} on the Open Food Facts read API (v3, product by barcode, food only).
 * The request carries the checked GTIN and the stack's User-Agent only: no seller, product, session
 * or buyer data. A redirect (the code is a non-food product) counts as not found; every other
 * failure is `unavailable` or `timeout`, so the seller enters by hand.
 */
export class OpenFoodFactsBarcodeSource implements FoodBarcodeSource {
  constructor(
    private readonly userAgent: string | null,
    private readonly fetchImpl: BarcodeFetch = (url, init) => fetch(url, init),
  ) {}

  configured(): boolean {
    return this.userAgent !== null;
  }

  async lookup(gtin: string, timeoutMs: number): Promise<BarcodeLookupAnswer> {
    if (this.userAgent === null) return { ok: false, failure: 'not-configured' };
    if (!/^\d{8,14}$/.test(gtin)) return { ok: false, failure: 'not-found' };
    const url =
      `${OPEN_FOOD_FACTS_ORIGIN}/api/v3/product/${gtin}` +
      `?product_type=food&fields=${OPEN_FOOD_FACTS_FIELDS.join(',')}`;
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const response = await this.fetchImpl(url, {
        method: 'GET',
        headers: { 'User-Agent': this.userAgent, Accept: 'application/json' },
        redirect: 'manual',
        signal,
      });
      if (response.status === 404 || (response.status >= 300 && response.status < 400)) {
        await response.body?.cancel();
        return { ok: false, failure: 'not-found' };
      }
      if (response.status !== 200) {
        await response.body?.cancel();
        return { ok: false, failure: 'unavailable' };
      }
      const text = await boundedText(response, OPEN_FOOD_FACTS_MAX_BYTES);
      if (text === null) return { ok: false, failure: 'unavailable' };
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed !== 'object' || parsed === null)
        return { ok: false, failure: 'unavailable' };
      const { status, product } = parsed as { status?: unknown; product?: unknown };
      if (status === 'failure') return { ok: false, failure: 'not-found' };
      if (typeof product !== 'object' || product === null) {
        return { ok: false, failure: 'not-found' };
      }
      return { ok: true, product };
    } catch {
      return { ok: false, failure: signal.aborted ? 'timeout' : 'unavailable' };
    }
  }
}
