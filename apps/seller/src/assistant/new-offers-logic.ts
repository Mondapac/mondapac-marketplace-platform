// The price list's rows that are not Offers yet (seller assistant phase 1, PR 8): the pure parts.
// "Matched" rows (and "Likely" rows the seller confirmed) become draft Offers on the platform
// product, through the same create as "Add offer"; their list price and stock are handed to the
// quick entry table as unsaved values. "Not on Mondapac" rows go into the seller's own product
// import file (john's choice of 9 Dec 2026): the seller completes it and imports it as always.
// Nothing here saves a price or stock level. No React.

import type { ImportTemplateMode } from '../catalog/import/import-types.ts';
import type { ResultRow } from './price-list-logic.ts';

/** A platform product a row will become a draft Offer on, with the list's values. */
export interface NewOfferRow {
  readonly line: number;
  readonly productId: string;
  readonly productCode: string;
  readonly name: string;
  readonly priceMinor: string | null;
  readonly stock: number | null;
}

/**
 * The rows "Sell" makes drafts for: every "Matched" row and each "Likely" row the seller confirmed,
 * once per product (the first line wins: one product has one Offer), in the list's order.
 */
export function newOfferRows(
  rows: readonly ResultRow[],
  confirmed: ReadonlySet<number>,
): NewOfferRow[] {
  const seen = new Set<string>();
  const out: NewOfferRow[] = [];
  for (const row of rows) {
    const { status, product } = row.match;
    if (product == null || product.alreadySelling) continue;
    if (status !== 'matched' && !(status === 'likely' && confirmed.has(row.line))) continue;
    if (seen.has(product.productId)) continue;
    seen.add(product.productId);
    out.push({
      line: row.line,
      productId: product.productId,
      productCode: product.productCode,
      name: product.name ?? product.productCode,
      priceMinor: row.priceMinor,
      stock: row.stock,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The hand-over to the quick entry table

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

export function prefillOf(
  created: readonly { readonly offerId: string; readonly row: NewOfferRow }[],
  currency: string,
  now: number,
): Prefill {
  return {
    savedAt: now,
    currency,
    offers: Object.fromEntries(
      created.map(({ offerId, row }) => [
        offerId,
        { priceMinor: row.priceMinor, stock: row.stock },
      ]),
    ),
  };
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

// ---------------------------------------------------------------------------------------------
// The seller's own product import file

/** The template columns a "Not on Mondapac" row fills; the seller fills the rest. */
const FILLED: Readonly<Record<string, (row: ResultRow) => string>> = {
  sku: (row) => row.sku ?? '',
  title: (row) => [row.name, row.size].filter((part) => part != null && part !== '').join(' '),
  brand: (row) => row.brand ?? '',
  gtin: (row) => row.barcode ?? '',
};

/**
 * A cell as CSV text. A value a spreadsheet would run as a formula (= + - @, tab, return) gets a
 * leading apostrophe, so the file never runs anything when the seller opens it.
 */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** The "Not on Mondapac" rows of a result, in the list's order. */
export function notOnPlatformRows(rows: readonly ResultRow[]): ResultRow[] {
  return rows.filter((row) => row.match.status === 'not-on-platform');
}

/**
 * The import file for the seller's own products ("my-products" mode), with the template's own
 * headers: the row's SKU, title (name and size), brand and barcode filled, every other column left
 * for the seller (category, type and the rest). Price and stock are not import columns; they are
 * set on the Offer after the import.
 */
export function ownProductsCsv(template: ImportTemplateMode, rows: readonly ResultRow[]): string {
  const header = template.columns.map((column) => csvCell(column.header)).join(',');
  const lines = rows.map((row) =>
    template.columns.map((column) => csvCell(FILLED[column.key]?.(row) ?? '')).join(','),
  );
  return [header, ...lines].join('\r\n') + '\r\n';
}
