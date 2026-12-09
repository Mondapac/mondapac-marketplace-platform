// The quick entry table's hand-over of unsaved values (seller assistant phase 1, PR 8). Another
// screen (the price list result) may leave a price and stock level per new draft Offer in this
// tab's sessionStorage; the table reads it once, checks it as data and types the values into its
// unsaved fields. Nothing here saves anything. The contract is catalog's: the table works the same
// when nothing (or no assistant) wrote it. No React.

/** Where the list's values wait for the quick entry table (this tab only). */
export const PREFILL_KEY = 'mondapac.price-list.prefill.v1';
/** They are used within this time, as long as the suggestions of a price list live. */
export const PREFILL_LIFETIME_MS = 30 * 60 * 1000;

export interface PrefillValue {
  readonly priceMinor: string | null;
  readonly stock: number | null;
}

export interface Prefill {
  readonly savedAt: number;
  readonly currency: string;
  /** By the new draft Offer's id. */
  readonly offers: Readonly<Record<string, PrefillValue>>;
}

const MINOR = /^\d{1,16}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The stored hand-over, checked: anything malformed or too old is nothing, and a price of another
 * currency (or for a reader that shows no prices, `currency` null) is left out. The values are only
 * typed into fields the seller then saves, but they are checked as data.
 */
export function readPrefill(
  text: string | null,
  currency: string | null,
  now: number,
): Prefill | null {
  if (text === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { savedAt, currency: stored, offers } = value as Record<string, unknown>;
  if (typeof savedAt !== 'number' || now - savedAt > PREFILL_LIFETIME_MS || now < savedAt) {
    return null;
  }
  if (typeof stored !== 'string' || typeof offers !== 'object' || offers === null) return null;
  const pricesUsable = currency !== null && stored === currency;
  const out: Record<string, PrefillValue> = {};
  for (const [offerId, entry] of Object.entries(offers as Record<string, unknown>)) {
    if (!UUID.test(offerId) || typeof entry !== 'object' || entry === null) continue;
    const { priceMinor, stock } = entry as Record<string, unknown>;
    out[offerId] = {
      priceMinor:
        pricesUsable && typeof priceMinor === 'string' && MINOR.test(priceMinor)
          ? priceMinor
          : null,
      stock:
        typeof stock === 'number' && Number.isInteger(stock) && stock >= 0 && stock <= 1_000_000
          ? stock
          : null,
    };
  }
  return { savedAt, currency: stored, offers: out };
}

/**
 * The unsaved values the quick entry table starts with: for each new draft with one size, the
 * list's price when the size has none yet, and its stock when the seller has one location and the
 * size has none there yet. A field with a value already keeps it.
 */
export function prefillDrafts(
  prefill: Prefill,
  groups: readonly {
    readonly offerId: string;
    readonly rows: readonly {
      readonly variantId: string;
      readonly retired: boolean;
      readonly hasPrice: boolean;
      readonly hasStock: boolean;
    }[];
  }[],
  options: {
    readonly price: boolean;
    readonly stockSourceId: string | null;
    readonly priceText: (minor: string) => string;
  },
): { readonly prices: Record<string, string>; readonly stocks: Record<string, string> } {
  const prices: Record<string, string> = {};
  const stocks: Record<string, string> = {};
  for (const group of groups) {
    const value = prefill.offers[group.offerId];
    if (value === undefined) continue;
    const live = group.rows.filter((row) => !row.retired);
    const row = live[0];
    if (live.length !== 1 || row === undefined) continue;
    if (options.price && value.priceMinor !== null && !row.hasPrice) {
      prices[row.variantId] = options.priceText(value.priceMinor);
    }
    if (options.stockSourceId !== null && value.stock !== null && !row.hasStock) {
      stocks[`${row.variantId}:${options.stockSourceId}`] = String(value.stock);
    }
  }
  return { prices, stocks };
}
