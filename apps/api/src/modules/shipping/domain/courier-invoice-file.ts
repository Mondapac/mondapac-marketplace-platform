import { IMPORT_LIMITS, unguardCell, type ImportLimits } from '@mondapac/platform-import';
import type { ParsedTable } from '@mondapac/platform-import';
import { err, minorUnitExponent, ok, Temporal } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import {
  INVOICE_DATE_FORMATS,
  isCourierChargeKind,
  type CourierChargeKind,
  type CourierInvoiceMapping,
  type InvoiceDateFormat,
  type KindWord,
} from './courier-invoice';

// Reading a fleet's invoice file. No fleet's format is known here: an admin says which column is
// what. A cell that cannot be read exactly refuses the file with its row number; nothing is guessed,
// rounded or silently dropped, and no refusal holds a value. Pure rules only.

/**
 * The limits of an invoice file: the shared import limits, with a smaller file and cell. The cast is
 * for `cellChars`, whose shared type is the shared number itself.
 */
export const COURIER_INVOICE_FILE_LIMITS = Object.freeze({
  ...IMPORT_LIMITS,
  fileBytes: 5 * 1024 * 1024,
  decompressedBytes: 25 * 1024 * 1024,
  cellChars: 2_000,
}) as unknown as ImportLimits;

export const MAX_KIND_WORDS = 20;
export const MAX_KIND_WORD_CHARS = 40;
export const MAX_COLUMN_NAME_CHARS = 100;
export const MAX_COURIER_REFERENCE_CHARS = 120;
export const MAX_ORDER_REFERENCE_CHARS = 60;
/** Refused rows named in an answer; the count tells how many there were. */
export const MAX_REPORTED_ROWS = 20;

export interface FieldIssue {
  readonly path: string;
  readonly code: string;
}

const cellOf = (cells: readonly string[], column: number | null): string =>
  column === null ? '' : unguardCell(cells[column] ?? '').trim();

// The columns, as the mapping step shows them

export const COLUMN_SAMPLES = ['empty', 'amount', 'date', 'number', 'code', 'text'] as const;
export type ColumnSample = (typeof COLUMN_SAMPLES)[number];

export interface InvoiceFileColumn {
  readonly index: number;
  readonly name: string;
  /** What the column's first filled cell looks like. */
  readonly sample: ColumnSample;
  /** An amount as it is, or the letters in front of a code (`del_…`); null for anything else. */
  readonly hint: string | null;
}

const AMOUNT_LIKE = /^[-−+(]?\s*(?:[A-Z]{0,3}[$€£¥])?\s*[-−]?\d[\d,]*\.\d{1,3}\)?$/;
const DATE_LIKE = /^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})(?:[T ].*)?$/;
const NUMBER_LIKE = /^[\d\s()+.,-]+$/;
const CODE_LIKE = /^(?=.*\d)[A-Za-z0-9_-]{6,}$/;

/**
 * What a cell looks like, without showing it: a file holds names, addresses and phone numbers in
 * columns nobody maps. Only an amount is shown as it is.
 */
export function maskedSample(cell: string): Pick<InvoiceFileColumn, 'sample' | 'hint'> {
  const text = cell.trim();
  if (text === '') return { sample: 'empty', hint: null };
  if (text.length <= 20 && AMOUNT_LIKE.test(text)) return { sample: 'amount', hint: text };
  if (DATE_LIKE.test(text)) return { sample: 'date', hint: null };
  if (NUMBER_LIKE.test(text)) return { sample: 'number', hint: null };
  if (CODE_LIKE.test(text)) {
    const prefix = /^[A-Za-z]{1,4}[_-]/.exec(text)?.[0] ?? null;
    return { sample: 'code', hint: prefix === null ? null : `${prefix}…` };
  }
  return { sample: 'text', hint: null };
}

/**
 * True when the first row reads as data (an amount, a date or an e-mail address in it): the file has
 * no header row, and showing its "column names" would show a delivery.
 */
export function headerLooksLikeData(header: readonly string[]): boolean {
  return header.some((cell) => {
    const { sample } = maskedSample(cell);
    return sample === 'amount' || sample === 'date' || cell.includes('@');
  });
}

export function describeColumns(table: ParsedTable): readonly InvoiceFileColumn[] {
  return table.header.map((name, index) => {
    const filled = table.rows.find((row) => cellOf(row.cells, index) !== '');
    return {
      index,
      name: Array.from(name.replace(/\p{C}/gu, ' ').trim())
        .slice(0, MAX_COLUMN_NAME_CHARS)
        .join(''),
      ...maskedSample(filled === undefined ? '' : cellOf(filled.cells, index)),
    };
  });
}

const normalised = (text: string): string =>
  text.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLowerCase();

/** The text a layout's fingerprint is taken of: the column names in order, spelling forgiven. */
export const headerKey = (header: readonly string[]): string =>
  JSON.stringify(header.map(normalised));

/**
 * The distinct words of a column that may name the kind of charge, a blank cell as `''` (not for the
 * last row, which may be the total). Null when the column does not hold such words: too many, too
 * long, an e-mail address or a long number. The answer never says what was in it.
 */
export function kindWordsOf(table: ParsedTable, column: number): readonly string[] | null {
  const words = new Set<string>();
  for (const [position, row] of table.rows.entries()) {
    const word = normalised(cellOf(row.cells, column));
    if (word === '' && position === table.rows.length - 1) continue;
    if (word.length > MAX_KIND_WORD_CHARS || word.includes('@') || /\d{5}/.test(word)) return null;
    words.add(word);
    if (words.size > MAX_KIND_WORDS) return null;
  }
  return [...words].sort();
}

// The mapping an admin sends

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const COLUMN_NAMES = [
  'amount',
  'courierReference',
  'orderReference',
  'kind',
  'date',
  'gst',
] as const;

/**
 * Checks a mapping against a file of `columnCount` columns. It needs an amount and at least one of
 * the two references; a date column needs its format; amounts without GST need the file's own GST
 * column, because the platform never works a fleet's GST out by itself. Amounts with GST may have
 * that column too. `noGst` (absent: false) says the fleet charged none.
 */
export function parseInvoiceMapping(
  input: unknown,
  columnCount: number,
): Result<CourierInvoiceMapping, readonly FieldIssue[]> {
  if (!isRecord(input)) return err([{ path: 'mapping', code: 'type' }]);
  const issues: FieldIssue[] = [];
  const issue = (path: string, code: string) => issues.push({ path: `mapping.${path}`, code });
  const raw = isRecord(input.columns) ? input.columns : {};
  if (!isRecord(input.columns)) issue('columns', 'type');
  for (const key of Object.keys(raw)) {
    if (!(COLUMN_NAMES as readonly string[]).includes(key)) {
      issue('columns', 'unknown-field');
      break;
    }
  }
  const used = new Set<number>();
  const columnOf = (name: (typeof COLUMN_NAMES)[number]): number | null => {
    const value = raw[name] ?? null;
    if (value === null) return null;
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      issue(`columns.${name}`, 'type');
      return null;
    }
    if (value < 0 || value >= columnCount) {
      issue(`columns.${name}`, 'out-of-range');
      return null;
    }
    if (used.has(value)) issue(`columns.${name}`, 'duplicate');
    used.add(value);
    return value;
  };
  const amount = columnOf('amount');
  const courierReference = columnOf('courierReference');
  const orderReference = columnOf('orderReference');
  const kind = columnOf('kind');
  const date = columnOf('date');
  const gst = columnOf('gst');
  if (issues.length === 0) {
    if (amount === null) issue('columns.amount', 'required');
    if (courierReference === null && orderReference === null) {
      issue('columns.courierReference', 'reference-required');
    }
  }

  const dateFormat = INVOICE_DATE_FORMATS.find((format) => format === input.dateFormat) ?? null;
  if (dateFormat === null && (input.dateFormat ?? null) !== null) issue('dateFormat', 'invalid');
  else if (date !== null && dateFormat === null) issue('dateFormat', 'required');
  else if (date === null && dateFormat !== null) issue('dateFormat', 'unexpected');

  const amountsIncludeGst = input.amountsIncludeGst;
  if (typeof amountsIncludeGst !== 'boolean') issue('amountsIncludeGst', 'type');
  const noGst = input.noGst ?? false;
  if (typeof noGst !== 'boolean') issue('noGst', 'type');
  else if (noGst) {
    if (amountsIncludeGst === true) issue('noGst', 'unexpected');
    if (gst !== null) issue('columns.gst', 'unexpected');
  } else if (amountsIncludeGst === false && gst === null) issue('columns.gst', 'required');

  const kindWords = parseKindWords(input.kindWords ?? [], issue);
  if (kind === null && kindWords.length > 0) issue('kindWords', 'unexpected');

  if (
    issues.length > 0 ||
    amount === null ||
    typeof amountsIncludeGst !== 'boolean' ||
    typeof noGst !== 'boolean'
  ) {
    return err(issues);
  }
  return ok({
    columns: { amount, courierReference, orderReference, kind, date, gst },
    dateFormat,
    amountsIncludeGst,
    noGst,
    kindWords,
  });
}

function parseKindWords(
  input: unknown,
  issue: (path: string, code: string) => void,
): readonly KindWord[] {
  if (!Array.isArray(input)) {
    issue('kindWords', 'type');
    return [];
  }
  if (input.length > MAX_KIND_WORDS) {
    issue('kindWords', 'too-many');
    return [];
  }
  const words = new Map<string, CourierChargeKind>();
  for (const [index, entry] of (input as unknown[]).entries()) {
    const path = `kindWords.${String(index)}`;
    if (!isRecord(entry) || typeof entry.word !== 'string') {
      issue(path, 'type');
      continue;
    }
    const word = normalised(entry.word);
    if (word.length > MAX_KIND_WORD_CHARS) issue(path, 'too-long');
    else if (!isCourierChargeKind(entry.kind)) issue(path, 'invalid');
    else if (words.has(word)) issue(path, 'duplicate');
    else words.set(word, entry.kind);
  }
  return [...words].map(([word, kind]) => ({ word, kind }));
}

// The lines

export interface CourierInvoiceFileLine {
  /** The row as a spreadsheet numbers it (the header is 1). */
  readonly rowNumber: number;
  readonly courierReference: string | null;
  readonly orderReference: string | null;
  readonly kind: CourierChargeKind;
  /** Minor units, GST included; below zero for a credit, which is always an `adjustment`. */
  readonly billedMinor: bigint;
  /**
   * The GST in `billedMinor`, from the file's own column; zero when the fleet charged none, and null
   * when the file does not state it. It is never worked out from the amount.
   */
  readonly gstMinor: bigint | null;
  /** The day of the delivery (`YYYY-MM-DD`), when the file has one. */
  readonly chargedOn: string | null;
}

export type RowRefusalCode =
  | 'amount-required'
  | 'amount-invalid'
  | 'gst-required'
  | 'gst-invalid'
  | 'reference-invalid'
  | 'kind-unknown'
  | 'date-invalid'
  /** The file's own total row does not equal the sum of its lines. */
  | 'total-mismatch';

export interface RowRefusal {
  readonly rowNumber: number;
  readonly code: RowRefusalCode;
}

export interface CourierInvoiceFileLines {
  readonly lines: readonly CourierInvoiceFileLine[];
  /** The sum of `billedMinor`. */
  readonly totalMinor: bigint;
  /** Rows left out, each named so that the admin sees them: the file's total row and empty rows. */
  readonly skipped: readonly { readonly rowNumber: number; readonly reason: 'total' | 'blank' }[];
}

/** Why the rows were refused: the first rows with their codes, and how many there were. */
export type InvoiceRowsRefusal =
  | {
      readonly code: 'shipping.courier-invoice-rows-invalid';
      readonly rows: readonly RowRefusal[];
      readonly rowCount: number;
    }
  | { readonly code: 'shipping.courier-invoice-no-lines' };

const AMOUNT = /^(?:([A-Z]{3})|([A-Z]{0,3})([$€£¥]))?\s*(\d{1,3}(?:,\d{3})+|\d{1,12})(?:\.(\d+))?$/;

/** The currencies of a sign that names one; `$` is shared, so only the letters before it tell. */
const SIGN_CURRENCIES: Readonly<Record<string, readonly string[]>> = {
  '€': ['EUR'],
  '£': ['GBP'],
  '¥': ['JPY', 'CNY'],
};

/**
 * An amount in minor units, or null when the text is not exactly one: a sign or accounting brackets,
 * a currency sign (or the invoice's own currency code), thousands commas and no more decimals than
 * the currency has (zeros after them are fine). Never a float, never rounded; `13,40` is refused.
 */
export function parseInvoiceAmount(text: string, currency: string): bigint | null {
  let rest = text.trim().replaceAll('−', '-');
  let negative = false;
  const bracketed = /^\((.*)\)$/.exec(rest);
  if (bracketed !== null) {
    negative = true;
    rest = (bracketed[1] ?? '').trim();
  } else if (/^[-+]/.test(rest)) {
    negative = rest.startsWith('-');
    rest = rest.slice(1).trim();
  }
  if (rest.endsWith(` ${currency}`)) rest = rest.slice(0, -currency.length).trim();
  // "$-13.40": the sign may stand after the currency sign.
  const inner = bracketed === null && !/^[-+]/.test(text.trim().replaceAll('−', '-'));
  const signed = /^([^\d-]*)-(.*)$/.exec(rest);
  if (inner && signed !== null) {
    negative = true;
    rest = `${signed[1] ?? ''}${signed[2] ?? ''}`;
  }
  const match = AMOUNT.exec(rest);
  if (match === null) return null;
  const [, code, letters = '', sign = '', digits = '', decimals = ''] = match;
  // `USD 5`, `US$5` or `€5` on an AUD invoice is another currency's amount: refused, not converted.
  if (code !== undefined && code !== currency) return null;
  if (!currency.startsWith(letters)) return null;
  if (sign !== '' && sign !== '$' && SIGN_CURRENCIES[sign]?.includes(currency) !== true)
    return null;
  const whole = digits.replaceAll(',', '');
  if (whole.length > 12) return null;
  const exponent = minorUnitExponent(currency);
  if (/[1-9]/.test(decimals.slice(exponent))) return null;
  const minor = BigInt(whole + decimals.slice(0, exponent).padEnd(exponent, '0'));
  return negative ? -minor : minor;
}

/** A day as `YYYY-MM-DD`, or null. A date a spreadsheet stored as a date needs no format. */
export function parseInvoiceDate(text: string, format: InvoiceDateFormat): string | null {
  const day = text.trim().split(/[T\s]/, 1)[0] ?? '';
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  const parts = iso ?? /^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})$/.exec(day);
  if (parts === null) return null;
  const order: InvoiceDateFormat = iso === null ? format : 'ymd';
  const at = (unit: string): string => parts[order.indexOf(unit) + 1] ?? '';
  const yearText = at('y');
  if (yearText.length !== 2 && yearText.length !== 4) return null;
  if (at('m').length > 2 || at('d').length > 2) return null;
  const year = Number(yearText) + (yearText.length === 2 ? 2000 : 0);
  if (year < 2000 || year > 2100) return null;
  try {
    return Temporal.PlainDate.from(
      { year, month: Number(at('m')), day: Number(at('d')) },
      { overflow: 'reject' },
    ).toString();
  } catch {
    return null;
  }
}

/** Ids only: a name, an address or a sentence is not a reference and is never stored as one. */
const REFERENCE = /^[A-Za-z0-9._:#/-]+$/;

/** GST goes the same way as its amount, and is less than an amount that includes it. */
function gstFits(gst: bigint, amount: bigint, included: boolean): boolean {
  if (gst === 0n) return true;
  if ((amount > 0n && gst < 0n) || (amount < 0n && gst > 0n)) return false;
  if (!included) return true;
  return amount < 0n ? gst > amount : gst > 0n && gst < amount;
}

const TOTAL_WORD = /^(?:grand |invoice )?total:?$/i;

/**
 * Turns the mapped columns of a file into lines; every other column is dropped here. A last row
 * without a reference that holds the sum of the others is the file's total and is left out. Any row
 * that cannot be read refuses the whole file: a line that quietly went missing would make the
 * invoice look cheaper than it is.
 */
export function readInvoiceLines(
  table: ParsedTable,
  mapping: CourierInvoiceMapping,
  currency: string,
): Result<CourierInvoiceFileLines, InvoiceRowsRefusal> {
  const { columns, dateFormat, amountsIncludeGst, noGst } = mapping;
  const kinds = new Map(mapping.kindWords.map(({ word, kind }) => [word, kind]));
  const lines: CourierInvoiceFileLine[] = [];
  const skipped: { rowNumber: number; reason: 'total' | 'blank' }[] = [];
  const refused: RowRefusal[] = [];
  let totalMinor = 0n;
  let beforeGst = 0n;

  for (const [position, row] of table.rows.entries()) {
    const { rowNumber } = row;
    const refuse = (code: RowRefusalCode) => refused.push({ rowNumber, code });
    let courierReference = cellOf(row.cells, columns.courierReference);
    let orderReference = cellOf(row.cells, columns.orderReference);
    const last = position === table.rows.length - 1;
    const saysTotal =
      last && (TOTAL_WORD.test(courierReference) || TOTAL_WORD.test(orderReference));
    if (saysTotal) {
      courierReference = '';
      orderReference = '';
    }
    const unnamed = courierReference === '' && orderReference === '';
    const amountText = cellOf(row.cells, columns.amount);
    if (amountText === '') {
      if (unnamed) skipped.push({ rowNumber, reason: 'blank' });
      else refuse('amount-required');
      continue;
    }
    const amount = parseInvoiceAmount(amountText, currency);
    if (amount === null) {
      refuse('amount-invalid');
      continue;
    }
    if (last && unnamed && lines.length > 0) {
      if (amount === beforeGst || amount === totalMinor) {
        skipped.push({ rowNumber, reason: 'total' });
        continue;
      }
      if (saysTotal) {
        // Rows already refused are missing from the sum: name those, not the total.
        if (refused.length === 0) refuse('total-mismatch');
        continue;
      }
    }

    let gstMinor: bigint | null = noGst ? 0n : null;
    const gstText = cellOf(row.cells, columns.gst);
    if (gstText !== '') {
      gstMinor = parseInvoiceAmount(gstText, currency);
      if (gstMinor === null || !gstFits(gstMinor, amount, amountsIncludeGst)) {
        refuse('gst-invalid');
        continue;
      }
    } else if (!amountsIncludeGst && !noGst) {
      // Without it the amount to pay is not known; inside an amount, a blank is only not stated.
      refuse('gst-required');
      continue;
    }
    if (
      (courierReference !== '' && !REFERENCE.test(courierReference)) ||
      (orderReference !== '' && !REFERENCE.test(orderReference)) ||
      courierReference.length > MAX_COURIER_REFERENCE_CHARS ||
      orderReference.length > MAX_ORDER_REFERENCE_CHARS
    ) {
      refuse('reference-invalid');
      continue;
    }
    const kind =
      columns.kind === null ? 'delivery' : kinds.get(normalised(cellOf(row.cells, columns.kind)));
    if (kind === undefined) {
      refuse('kind-unknown');
      continue;
    }
    const dateText = cellOf(row.cells, columns.date);
    const chargedOn =
      dateFormat === null || dateText === '' ? null : parseInvoiceDate(dateText, dateFormat);
    if (dateText !== '' && dateFormat !== null && chargedOn === null) {
      refuse('date-invalid');
      continue;
    }
    const billedMinor = amountsIncludeGst ? amount : amount + (gstMinor ?? 0n);
    beforeGst += amount;
    totalMinor += billedMinor;
    lines.push({
      rowNumber,
      courierReference: courierReference === '' ? null : courierReference,
      orderReference: orderReference === '' ? null : orderReference,
      kind: billedMinor < 0n ? 'adjustment' : kind,
      billedMinor,
      gstMinor,
      chargedOn,
    });
  }
  if (refused.length > 0) {
    return err({
      code: 'shipping.courier-invoice-rows-invalid',
      rows: refused.slice(0, MAX_REPORTED_ROWS),
      rowCount: refused.length,
    });
  }
  if (lines.length === 0) return err({ code: 'shipping.courier-invoice-no-lines' });
  return ok({ lines, totalMinor, skipped });
}

/** A real calendar day written as `YYYY-MM-DD`. */
export function isCalendarDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  try {
    return Temporal.PlainDate.from(text, { overflow: 'reject' }).toString() === text;
  } catch {
    return false;
  }
}
