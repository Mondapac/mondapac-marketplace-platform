// The seller's price list result page (seller assistant phase 1, PR 6): the pure parts. The API
// reads the list and matches it with code; nothing here changes an Offer. No React.

import type { BadgeTone } from '@mondapac/ui';

export const PRICE_LIST_PERMISSION = 'assistant.seller-assistant.use';
export const PRICE_LIST_PATH = 'assistant/own/seller-assistant/price-lists';
export const PRICE_FILE_PATH = 'assistant/own/seller-assistant/price-files';
export const CHANGE_SETS_PATH = 'assistant/own/seller-assistant/change-sets';

/** The largest file the API takes (5 MiB); a bigger one is refused here before it is sent. */
export const FILE_MAX_BYTES = 5 * 1024 * 1024;
/** Rows on one page of the result table. */
export const PAGE_SIZE = 50;

export const MATCH_STATUSES = [
  'matched',
  'likely',
  'pick-one',
  'already-selling',
  'not-on-platform',
  'cant-sell',
  'not-checked',
] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];

export interface ProductBody {
  readonly productId: string;
  readonly productCode: string;
  readonly name: string | null;
  readonly brandName: string | null;
  readonly categoryName: string | null;
  readonly alreadySelling: boolean;
}

export interface MatchBody {
  readonly status: MatchStatus;
  readonly by?: 'barcode' | 'sku';
  readonly product?: ProductBody | null;
  readonly offerId?: string | null;
  readonly candidates?: readonly ProductBody[];
  readonly total?: number;
  readonly reason?: 'not-your-categories' | 'no-activity';
}

export interface CurrentBody {
  readonly state: 'ready' | 'not-found' | 'several-variants' | 'no-variant';
  readonly variantId: string | null;
  readonly priceNowMinor: string | null;
  readonly stockNow: number | null;
}

export interface ResultRow {
  readonly line: number;
  readonly barcode: string | null;
  readonly sku: string | null;
  readonly name: string | null;
  readonly size: string | null;
  readonly brand: string | null;
  readonly priceMinor: string | null;
  readonly stock: number | null;
  readonly match: MatchBody;
  readonly current: CurrentBody | null;
}

export interface ChangeSetBody {
  readonly id: string;
  readonly kind: string;
  readonly expiresAt: string;
  readonly rows: number;
  readonly unchanged: number;
  readonly withheld: number;
  readonly outOfRange: number;
}

export interface PriceListResult {
  readonly header: readonly string[];
  readonly hasHeader: boolean;
  readonly mappingGuessed: boolean;
  readonly currency: string;
  readonly rows: readonly ResultRow[];
  readonly skipped: readonly { readonly line: number; readonly reason: string }[];
  readonly counts: Readonly<Record<string, number>>;
  readonly changeSet: ChangeSetBody | null;
  readonly changeSetNotice: string | null;
}

export function statusTone(status: MatchStatus): BadgeTone {
  switch (status) {
    case 'matched':
      return 'success';
    case 'likely':
    case 'pick-one':
      return 'attention';
    case 'already-selling':
      return 'info';
    case 'cant-sell':
      return 'critical';
    case 'not-on-platform':
    case 'not-checked':
      return 'neutral';
  }
}

export type StatusFilter = MatchStatus | 'all';

/** The rows of one status chip (or all), narrowed by a search over name, SKU, barcode and brand. */
export function filterRows(
  rows: readonly ResultRow[],
  status: StatusFilter,
  query: string,
): readonly ResultRow[] {
  const needle = query.trim().toLowerCase();
  return rows.filter((row) => {
    if (status !== 'all' && row.match.status !== status) return false;
    if (needle === '') return true;
    return [row.name, row.sku, row.barcode, row.brand, row.match.product?.name]
      .filter((value): value is string => typeof value === 'string')
      .some((value) => value.toLowerCase().includes(needle));
  });
}

export function pageCount(total: number, size: number = PAGE_SIZE): number {
  return Math.max(1, Math.ceil(total / size));
}

export function pageOf<T>(
  rows: readonly T[],
  page: number,
  size: number = PAGE_SIZE,
): readonly T[] {
  const last = pageCount(rows.length, size);
  const at = Math.min(Math.max(1, page), last);
  return rows.slice((at - 1) * size, at * size);
}

/** What the list suggests for an "already selling" row, compared with the Offer now. */
export interface Suggestion {
  readonly price: { readonly now: string | null; readonly list: string } | null;
  readonly stock: { readonly now: number | null; readonly list: number } | null;
}

/**
 * The values of the list that differ from the Offer's now. Only a row whose Offer could be
 * compared (`ready`) has any; the server decides which of them go into the change set.
 */
export function suggestionOf(row: ResultRow): Suggestion | null {
  const current = row.current;
  if (current === null || current.state !== 'ready') return null;
  const price =
    row.priceMinor !== null && row.priceMinor !== current.priceNowMinor
      ? { now: current.priceNowMinor, list: row.priceMinor }
      : null;
  const stock =
    row.stock !== null && current.stockNow !== null && row.stock !== current.stockNow
      ? { now: current.stockNow, list: row.stock }
      : null;
  return price === null && stock === null ? null : { price, stock };
}

/** The base64 of a file's bytes (the API takes a file this way), in chunks so a big one is safe. */
export function toBase64(bytes: Uint8Array): string {
  let text = '';
  const chunk = 0x8000;
  for (let start = 0; start < bytes.length; start += chunk) {
    text += String.fromCharCode(...bytes.subarray(start, start + chunk));
  }
  return btoa(text);
}

/** The failure codes the page has its own words for; any other shows the general text. */
export const KNOWN_FAILURES = [
  'assistant.off',
  'assistant.not-in-plan',
  'assistant.feature-off',
  'assistant.unavailable',
  'assistant.paused',
  'access.denied',
  'access.acting-as-refused',
  'request.throttled',
  'price-list.prices-must-include-tax',
  'price-list.mapping-needs-product-column',
  'price-list.mapping-invalid',
  'price-list.not-a-table',
  'price-list.empty',
  'price-list.text-too-long',
  'price-list.too-many-columns',
  'price-list.mapping-needs-price-or-stock',
  'price-list.too-many-rows',
  'file.busy',
  'file.too-large',
  'file.unreadable',
  'file.formula-cell',
  'file.unsupported-type',
  'file.too-many-pages',
  'file.image-too-large',
  'file.password-protected',
  'file.active-content',
  'price-list.photo-unreadable',
  'price-list.photo-empty',
  'validation.failed',
] as const;

/** A message key for a code: next-intl keys cannot hold a dot, so the dots become dashes. */
const keyOf = (code: string): string => code.replace(/\./g, '-');

export function failureKey(code: string): string {
  return (KNOWN_FAILURES as readonly string[]).includes(code) ? keyOf(code) : 'other';
}

/** The key of a skipped row's reason. */
export const skippedKey = keyOf;

/** The notices of a read that made no change set, with their own words. */
export const KNOWN_CHANGE_SET_NOTICES = [
  'nothing-to-change',
  'assistant.change-set-empty',
  'assistant.change-set-limit',
  'assistant.change-set-too-large',
] as const;

export function changeSetNoticeKey(code: string): string {
  return (KNOWN_CHANGE_SET_NOTICES as readonly string[]).includes(code) ? keyOf(code) : 'other';
}

/** The pictures and PDFs the reading takes (the API checks the bytes; this only narrows the picker). */
export const PHOTO_ACCEPT = 'image/png,image/jpeg,image/webp,application/pdf';

/** What the API answers for a picture or PDF: the table the model copied, to check. */
export interface PhotoTable {
  readonly header: readonly string[];
  readonly hasHeader: boolean;
  readonly rows: readonly { readonly line: number; readonly cells: readonly string[] }[];
  readonly mediaType: string;
  readonly pages: number;
  readonly maxRows: number;
}

/** One cell of the table as text for a pasted table: no Tab or line break can split it. */
const cellText = (cell: string): string => cell.replace(/[\t\r\n]+/g, ' ').trim();

/**
 * The checked table as the pasted Tab table the price list reader takes: the header row first (the
 * reader tells a header from a first data row), then the rows the seller kept.
 */
export function tableText(header: readonly string[], rows: readonly (readonly string[])[]): string {
  return [header, ...rows].map((cells) => cells.map(cellText).join('\t')).join('\n');
}
