import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';

// The seller assistant's price list reader (seller assistant design section 5, build phase 1, PR 5).
// Pure, deterministic code: a table that was already read from a file (catalog's shared, size-
// limited CSV and XLSX reader) or pasted as text becomes rows with a barcode, a SKU, a name, a size,
// a price and a stock count. No model is involved: the model never sees a cell here, and nothing
// here is an instruction (R9). A cell is only ever text; a formula never reaches this code (the
// XLSX reader refuses formula cells). Columns that are not needed (a cost, a supplier, an e-mail, a
// phone, an ABN) are dropped on the spot, never kept and never sent anywhere.

/** Rows of a pasted text (design section 5); a file reads up to the Market's and plan's limit. */
export const PASTED_ROWS_MAX = 500;
/** The longest pasted text, in characters (500 rows of 100 characters, with room to spare). */
export const PASTED_TEXT_MAX_CHARS = 60_000;
/** The widest table a pasted text may have. */
export const PASTED_COLUMNS_MAX = 64;
/** The longest cell kept, in characters; a longer one is cut (the file reader refuses 10,000). */
export const CELL_MAX_CHARS = 200;

/** What a column holds. `cost` is a role only so that it can be recognised and dropped. */
export const COLUMN_ROLES = [
  'barcode',
  'sku',
  'name',
  'size',
  'brand',
  'price',
  'stock',
  'ignore',
] as const;
export type ColumnRole = (typeof COLUMN_ROLES)[number];

/** Role to the 0-based column that carries it. Absent roles are not in the table. */
export type ColumnMapping = Readonly<Partial<Record<Exclude<ColumnRole, 'ignore'>, number>>>;

const SYNONYMS: Readonly<Record<Exclude<ColumnRole, 'ignore'>, readonly string[]>> = {
  barcode: ['barcode', 'gtin', 'ean', 'upc', 'ean13', 'gtin13', 'gtin14', 'plu', 'barcodenumber'],
  sku: ['sku', 'code', 'itemcode', 'productcode', 'stockcode', 'itemno', 'itemnumber', 'ref'],
  name: ['name', 'product', 'productname', 'item', 'itemname', 'description', 'title'],
  size: ['size', 'packsize', 'weight', 'unit', 'uom', 'volume', 'pack'],
  brand: ['brand', 'manufacturer', 'make'],
  price: [
    'price',
    'sellprice',
    'sellingprice',
    'retailprice',
    'unitprice',
    'rrp',
    'amount',
    'priceincgst',
    'pricegst',
  ],
  stock: ['stock', 'qty', 'quantity', 'onhand', 'stockonhand', 'soh', 'inventory', 'available'],
};

/** Header words of columns that are never read (a cost the seller has no right to share here, people). */
const DROPPED: readonly string[] = [
  'cost',
  'costprice',
  'buyprice',
  'wholesale',
  'supplier',
  'vendor',
  'email',
  'phone',
  'mobile',
  'abn',
  'contact',
  'customer',
  'customername',
  'address',
  'tel',
  'telephone',
  'supplierid',
  'suppliercode',
  'margin',
];

const headerKey = (cell: string): string =>
  cell
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]/g, '');

/**
 * Guesses the mapping from the header row: the first column whose normalised header is a known
 * synonym wins a role; a role is never given twice. A header that is a dropped word is skipped.
 */
export function suggestMapping(header: readonly string[]): ColumnMapping {
  const mapping: Partial<Record<Exclude<ColumnRole, 'ignore'>, number>> = {};
  header.forEach((cell, index) => {
    const key = headerKey(cell);
    if (key === '' || DROPPED.includes(key)) return;
    for (const role of Object.keys(SYNONYMS) as Exclude<ColumnRole, 'ignore'>[]) {
      if (mapping[role] === undefined && SYNONYMS[role].includes(key)) {
        mapping[role] = index;
        return;
      }
    }
  });
  return mapping;
}

/** True when at least one header cell is a word this reader knows (so row 1 is a header). */
export function looksLikeHeader(row: readonly string[]): boolean {
  return Object.keys(suggestMapping(row)).length > 0;
}

/** A table as read: the header cells and the data rows, each with the line a spreadsheet shows. */
export interface PriceTable {
  readonly header: readonly string[];
  readonly rows: readonly { readonly line: number; readonly cells: readonly string[] }[];
}

export type PastedTextFailure =
  | { readonly code: 'price-list.empty' }
  | { readonly code: 'price-list.text-too-long'; readonly max: number }
  | { readonly code: 'price-list.too-many-rows'; readonly max: number }
  | { readonly code: 'price-list.too-many-columns'; readonly max: number }
  | { readonly code: 'price-list.not-a-table' };

const hasControl = (text: string): boolean => {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if ((code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0x7f) {
      return true;
    }
  }
  return false;
};

/**
 * Reads a pasted table separated by Tab (what a spreadsheet copies). A text with no Tab is not read
 * here: the caller sends it to the CSV reader, which has the quoting rules. Free text (a line like
 * "Sunbulah rice 5 kg 18.50") is not a table and is refused here; reading it is the model's job,
 * in a later phase, and every price it reads must be confirmed by the seller.
 */
export function readTabbedText(text: string): Result<PriceTable, PastedTextFailure> {
  if (text.length > PASTED_TEXT_MAX_CHARS) {
    return err({ code: 'price-list.text-too-long', max: PASTED_TEXT_MAX_CHARS });
  }
  if (hasControl(text)) return err({ code: 'price-list.not-a-table' });
  const lines = text.split(/\r\n|\n|\r/).filter((line) => line.trim() !== '');
  if (lines.length === 0) return err({ code: 'price-list.empty' });
  if (!lines.some((line) => line.includes('\t'))) return err({ code: 'price-list.not-a-table' });
  const grid = lines.map((line) => line.split('\t').map((cell) => cell.trim()));
  const width = Math.max(...grid.map((row) => row.length));
  if (width > PASTED_COLUMNS_MAX) {
    return err({ code: 'price-list.too-many-columns', max: PASTED_COLUMNS_MAX });
  }
  const padded = grid.map((row) => [...row, ...Array<string>(width - row.length).fill('')]);
  const first = padded[0] ?? [];
  const hasHeader = looksLikeHeader(first);
  const header = hasHeader ? first : first.map((_, index) => columnLetter(index));
  const data = hasHeader ? padded.slice(1) : padded;
  if (data.length === 0) return err({ code: 'price-list.empty' });
  if (data.length > PASTED_ROWS_MAX) {
    return err({ code: 'price-list.too-many-rows', max: PASTED_ROWS_MAX });
  }
  const firstLine = hasHeader ? 2 : 1;
  return ok({
    header,
    rows: data.map((cells, index) => ({ line: firstLine + index, cells })),
  });
}

/** 0 is "A", 25 is "Z", 26 is "AA": the letters a spreadsheet shows, for a table with no header. */
export function columnLetter(index: number): string {
  let n = index;
  let letters = '';
  do {
    letters = String.fromCharCode(65 + (n % 26)) + letters;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return letters;
}

// ---------------------------------------------------------------------------------------------
// Prices and counts

/**
 * A price cell to minor units. Accepts a currency sign, spaces, a thousands separator and either
 * "." or "," as the decimal mark (the last separator is the decimal mark when both occur; one
 * separator followed by exactly one or two digits is a decimal mark; followed by three it is a
 * thousands separator). Whole-number maths only. A negative, zero, empty or malformed price, or one
 * with more decimals than the currency, is null: the row is skipped, never guessed.
 */
export function parsePriceMinor(cell: string, exponent: number): bigint | null {
  const stripped = cell.replace(/[\s$€£¥]|AUD|USD|NZD/gi, '');
  if (stripped === '' || !/^[0-9.,]+$/.test(stripped)) return null;
  let whole = stripped;
  let fraction = '';
  const last = Math.max(stripped.lastIndexOf('.'), stripped.lastIndexOf(','));
  if (last >= 0) {
    const mark = stripped[last] as string;
    const tail = stripped.slice(last + 1);
    const bothMarks = stripped.includes('.') && stripped.includes(',');
    const markCount = stripped.split(mark).length - 1;
    // A mark is the decimal mark when both kinds occur (the last one), or when it occurs once with
    // one or two digits after it; otherwise every mark is a thousands separator.
    const decimal =
      exponent > 0 && (bothMarks ? markCount === 1 : markCount === 1 && tail.length <= 2);
    // "18.555" is a mistyped decimal in an English-speaking Market, not eighteen thousand: refuse.
    if (!bothMarks && mark === '.' && markCount === 1 && tail.length > 2 && exponent > 0)
      return null;
    if (decimal) {
      whole = stripped.slice(0, last);
      fraction = tail;
    }
    // Thousands separators must group by three; anything else is a typo, not a price.
    const groups = whole.split(/[.,]/);
    if (groups.length > 1 && !groups.slice(1).every((group) => group.length === 3)) return null;
    whole = groups.join('');
  }
  if (!/^[0-9]+$/.test(whole) || (fraction !== '' && !/^[0-9]+$/.test(fraction))) return null;
  if (fraction.length > exponent) return null;
  const minor = BigInt(whole + fraction.padEnd(exponent, '0'));
  return minor > 0n ? minor : null;
}

/** A stock cell to a whole count (0 to a million); a decimal, a negative or text is null. */
export function parseStock(cell: string): number | null {
  const trimmed = cell.trim();
  // A comma is a thousands separator only between groups of three: "1,5" is not fifteen.
  if (trimmed.includes(',') && !/^[0-9]{1,3}(,[0-9]{3})+$/.test(trimmed)) return null;
  const text = trimmed.replace(/,/g, '');
  if (!/^[0-9]{1,7}$/.test(text)) return null;
  const count = Number(text);
  return count <= 1_000_000 ? count : null;
}

// ---------------------------------------------------------------------------------------------
// Rows

/** One row of the list, with only the columns that are used. */
export interface PriceListRow {
  /** The line of the file or pasted text (a spreadsheet's row number). */
  readonly line: number;
  readonly barcode: string | null;
  readonly sku: string | null;
  readonly name: string | null;
  readonly size: string | null;
  readonly brand: string | null;
  /** Minor units of the Market currency, GST included (the platform's price basis). */
  readonly priceMinor: bigint | null;
  readonly stock: number | null;
}

export type RowSkipReason =
  | 'price-list.row-blank'
  | 'price-list.row-no-product'
  | 'price-list.row-bad-price'
  | 'price-list.row-bad-stock';

export interface SkippedRow {
  readonly line: number;
  readonly reason: RowSkipReason;
}

export type MappingFailure =
  | { readonly code: 'price-list.mapping-invalid' }
  | { readonly code: 'price-list.mapping-needs-product-column' }
  | { readonly code: 'price-list.mapping-needs-price-or-stock' };

/** Checks a mapping against the table's width; a product column and a price or stock column. */
export function checkMapping(
  mapping: ColumnMapping,
  width: number,
): Result<ColumnMapping, MappingFailure> {
  const seen = new Set<number>();
  for (const [role, index] of Object.entries(mapping)) {
    if (!(role in SYNONYMS)) return err({ code: 'price-list.mapping-invalid' });
    if (!Number.isInteger(index) || index < 0 || index >= width || seen.has(index)) {
      return err({ code: 'price-list.mapping-invalid' });
    }
    seen.add(index);
  }
  if (mapping.barcode === undefined && mapping.sku === undefined && mapping.name === undefined) {
    return err({ code: 'price-list.mapping-needs-product-column' });
  }
  if (mapping.price === undefined && mapping.stock === undefined) {
    return err({ code: 'price-list.mapping-needs-price-or-stock' });
  }
  return ok(mapping);
}

const clean = (cell: string | undefined): string | null => {
  if (cell === undefined) return null;
  const text = cell.replace(/\s+/g, ' ').trim();
  return text === '' ? null : text.slice(0, CELL_MAX_CHARS);
};

/** What `readRows` answers: the usable rows, the skipped ones with a code, the counts. */
export interface ReadRows {
  readonly rows: readonly PriceListRow[];
  readonly skipped: readonly SkippedRow[];
}

/**
 * Turns the table's rows into price list rows with the mapping. Blank rows are not counted. A row
 * with no barcode, SKU or name cannot be matched; a price or stock cell that is not a plain number
 * skips the row (a row with a price and no stock is fine, and the other way round). At most
 * `maxRows` rows are returned; the caller has already refused a table with more.
 */
export function readRows(
  table: PriceTable,
  mapping: ColumnMapping,
  exponent: number,
  maxRows: number,
): ReadRows {
  const rows: PriceListRow[] = [];
  const skipped: SkippedRow[] = [];
  const cellAt = (cells: readonly string[], role: Exclude<ColumnRole, 'ignore'>) => {
    const index = mapping[role];
    return index === undefined ? null : clean(cells[index]);
  };
  for (const source of table.rows) {
    if (rows.length >= maxRows) break;
    const barcode = cellAt(source.cells, 'barcode');
    const sku = cellAt(source.cells, 'sku');
    const name = cellAt(source.cells, 'name');
    const priceCell = cellAt(source.cells, 'price');
    const stockCell = cellAt(source.cells, 'stock');
    if (source.cells.every((cell) => cell.trim() === '')) continue;
    if (barcode === null && sku === null && name === null) {
      skipped.push({ line: source.line, reason: 'price-list.row-no-product' });
      continue;
    }
    const priceMinor = priceCell === null ? null : parsePriceMinor(priceCell, exponent);
    if (priceCell !== null && priceMinor === null) {
      skipped.push({ line: source.line, reason: 'price-list.row-bad-price' });
      continue;
    }
    const stock = stockCell === null ? null : parseStock(stockCell);
    if (stockCell !== null && stock === null) {
      skipped.push({ line: source.line, reason: 'price-list.row-bad-stock' });
      continue;
    }
    if (priceMinor === null && stock === null) {
      skipped.push({ line: source.line, reason: 'price-list.row-blank' });
      continue;
    }
    rows.push({
      line: source.line,
      barcode,
      sku,
      name,
      size: cellAt(source.cells, 'size'),
      brand: cellAt(source.cells, 'brand'),
      priceMinor,
      stock,
    });
  }
  return { rows, skipped };
}
