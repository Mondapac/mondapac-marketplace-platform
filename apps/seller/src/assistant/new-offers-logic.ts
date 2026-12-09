// The price list's rows that are not Offers yet (seller assistant phase 1, PR 8): the pure parts.
// "Matched" rows (and "Likely" rows the seller confirmed) become draft Offers on the platform
// product, through the same create as "Add offer"; their list price and stock are handed to the
// quick entry table as unsaved values. "Not on Mondapac" rows go into the seller's own product
// import file (john's choice of 9 Dec 2026): the seller completes it and imports it as always.
// Nothing here saves a price or stock level. No React.

import { csvLine } from '@mondapac/platform-import';
import type { Prefill } from '../catalog/quick-entry-prefill.ts';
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
// The hand-over to the quick entry table (its contract is catalog's quick-entry-prefill.ts)

/**
 * The hand-over for the drafts just made, added to one still stored (`earlier`, already checked):
 * a second "Sell" after some creates failed keeps the first batch's values.
 */
export function prefillOf(
  created: readonly { readonly offerId: string; readonly row: NewOfferRow }[],
  currency: string,
  now: number,
  earlier: Prefill | null = null,
): Prefill {
  return {
    savedAt: now,
    currency,
    offers: {
      ...(earlier?.currency === currency ? earlier.offers : {}),
      ...Object.fromEntries(
        created.map(({ offerId, row }) => [
          offerId,
          { priceMinor: row.priceMinor, stock: row.stock },
        ]),
      ),
    },
  };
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

/** The "Not on Mondapac" rows of a result, in the list's order. */
export function notOnPlatformRows(rows: readonly ResultRow[]): ResultRow[] {
  return rows.filter((row) => row.match.status === 'not-on-platform');
}

/**
 * The import file for the seller's own products ("my-products" mode), with the template's own
 * headers: the row's SKU, title (name and size), brand and barcode filled, every other column left
 * for the seller (category, type and the rest). Every cell goes through the platform's formula
 * guard (`@mondapac/platform-import`), so the file never runs anything when the seller opens it. Price and stock are not import columns; they are
 * set on the Offer after the import.
 */
export function ownProductsCsv(template: ImportTemplateMode, rows: readonly ResultRow[]): string {
  const header = csvLine(template.columns.map((column) => column.header));
  const lines = rows.map((row) =>
    csvLine(template.columns.map((column) => FILLED[column.key]?.(row) ?? '')),
  );
  return [header, ...lines].join('');
}
