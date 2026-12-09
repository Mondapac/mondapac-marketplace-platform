// The price list's suggestions as unsaved values (seller assistant phase 1, PR 7): the pure parts.
// The change set of a read holds, for the Offers the seller already sells, the price and stock the
// list suggests and the version each value was read at. This page shows them as typed values the
// seller can keep, change or drop; "Save" sends them through the same pricing and inventory writes
// as the Offer page, so every rule of those writes holds. No React.

import { inputOf, minorOf } from '../price/money.ts';
import type { VariantPrice } from '../price/types.ts';
import type { StockCell } from '../stock/levels-types.ts';
import {
  stockKey,
  writesOf,
  type CellWrite,
  type TableRow,
} from '../catalog/variants-table-logic.ts';

export const PRICE_PREVIEWS_PATH = 'pricing/seller/regular-price-previews';
/** The preview route takes at most this many lines in one call. */
export const PREVIEW_MAX_LINES = 50;

/** One row of `GET assistant/own/seller-assistant/change-sets/:id`. */
export interface ChangeSetRowBody {
  readonly rowNo: number;
  readonly target:
    | { readonly kind: 'offer-price'; readonly offerId: string; readonly variantId: string }
    | {
        readonly kind: 'offer-stock';
        readonly offerId: string;
        readonly variantId: string;
        readonly sourceId: string;
      }
    | { readonly kind: 'draft-price'; readonly productId: string; readonly variantId: string }
    | { readonly kind: 'draft-stock'; readonly productId: string; readonly variantId: string };
  readonly before: ChangeSetValueBody | null;
  readonly after: ChangeSetValueBody;
  readonly baseVersion: number | null;
  readonly sourceLine: number | null;
  readonly used: boolean;
}

export type ChangeSetValueBody =
  { readonly amount: string; readonly currency: string } | { readonly count: number };

export interface ChangeSetViewBody {
  readonly id: string;
  readonly kind: string;
  readonly state: 'live' | 'expired' | 'discarded' | 'used';
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly rows: readonly ChangeSetRowBody[];
}

/** One suggested value for an Offer the seller sells: a regular price or one location's stock. */
export interface Suggested {
  /** `price:<offer>:<variant>` or `stock:<offer>:<variant>:<source>`. */
  readonly key: string;
  readonly kind: 'price' | 'stock';
  /** The line of the price list it came from; null when the set did not say. */
  readonly line: number | null;
  readonly offerId: string;
  readonly variantId: string;
  /** Stock only: the location. */
  readonly sourceId: string | null;
  /** The value when the list was read: minor units for a price, a count for stock; null for none. */
  readonly before: string | null;
  /** The list's value, in the same units. */
  readonly after: string;
  /** The version `before` was read at (the save's expected version); null for none yet. */
  readonly baseVersion: number | null;
}

const amountOf = (value: ChangeSetValueBody): string =>
  'amount' in value ? value.amount : String(value.count);

export const priceKey = (offerId: string, variantId: string): string =>
  `price:${offerId}:${variantId}`;
export const stockSuggestionKey = (offerId: string, variantId: string, sourceId: string): string =>
  `stock:${offerId}:${variantId}:${sourceId}`;

/**
 * The suggestions a page can stage: the rows for Offers the seller has (a draft Offer's rows are
 * staged by the quick entry table), not used by an earlier save, in the set's order.
 */
export function suggestionsOf(view: ChangeSetViewBody): Suggested[] {
  return view.rows.flatMap((row): Suggested[] => {
    if (row.used) return [];
    const target = row.target;
    if (target.kind === 'offer-price') {
      return [
        {
          key: priceKey(target.offerId, target.variantId),
          kind: 'price',
          line: row.sourceLine,
          offerId: target.offerId,
          variantId: target.variantId,
          sourceId: null,
          before: row.before === null ? null : amountOf(row.before),
          after: amountOf(row.after),
          baseVersion: row.baseVersion,
        },
      ];
    }
    if (target.kind === 'offer-stock') {
      return [
        {
          key: stockSuggestionKey(target.offerId, target.variantId, target.sourceId),
          kind: 'stock',
          line: row.sourceLine,
          offerId: target.offerId,
          variantId: target.variantId,
          sourceId: target.sourceId,
          before: row.before === null ? null : amountOf(row.before),
          after: amountOf(row.after),
          baseVersion: row.baseVersion,
        },
      ];
    }
    return [];
  });
}

/** The text a suggestion's field starts with: a price in major units, stock as a count. */
export function suggestedText(item: Suggested, currency: string): string {
  return item.kind === 'price' ? inputOf(item.after, currency) : item.after;
}

/** The field texts of a page, by suggestion key; a dropped suggestion has none. */
export type SuggestionTexts = Readonly<Record<string, string>>;

export function initialTexts(items: readonly Suggested[], currency: string): SuggestionTexts {
  return Object.fromEntries(items.map((item) => [item.key, suggestedText(item, currency)]));
}

/** Whether a field still holds the list's value ("✦ Suggested") or the seller changed it. */
export function isEdited(item: Suggested, text: string, currency: string): boolean {
  if (item.kind === 'price') {
    const typed = minorOf(text.trim(), currency);
    return typed === null || typed !== item.after;
  }
  return text.trim() !== item.after;
}

/** What one Offer's save sends, built as the Offer page builds it, and the fields not valid. */
export interface SuggestionPlan {
  readonly offerId: string;
  /** The sizes as the list read them: their version is what the writes expect. */
  readonly rows: readonly TableRow[];
  readonly writes: readonly CellWrite[];
  /** Keys of the suggestions whose field cannot be sent (not money, not a whole count). */
  readonly invalid: readonly string[];
  /** The suggestion key of each write, in the writes' order. */
  readonly keys: readonly string[];
}

function priceAsRead(item: Suggested, currency: string): VariantPrice {
  return {
    variantId: item.variantId,
    seriesVersion: item.baseVersion,
    currency,
    inForce: item.before === null ? null : { amount: item.before, effectiveFrom: '' },
    held: null,
    special: null,
    heldSpecial: null,
    retired: false,
  };
}

function stockAsRead(item: Suggested): StockCell | null {
  if (item.before === null || item.baseVersion === null || item.sourceId === null) return null;
  return {
    variantId: item.variantId,
    sourceId: item.sourceId,
    onHand: Number(item.before),
    held: 0,
    version: item.baseVersion,
    retired: false,
  };
}

/**
 * The writes of the kept suggestions, per Offer, in the order of the set. A field equal to the
 * value read sends nothing. Each size is a table row carrying the version its value was read at,
 * so a value changed since the list was read is refused as stale, never overwritten.
 */
export function suggestionPlans(
  items: readonly Suggested[],
  texts: SuggestionTexts,
  currency: string,
): SuggestionPlan[] {
  const byOffer = new Map<string, Suggested[]>();
  for (const item of items) {
    if (texts[item.key] === undefined) continue;
    byOffer.set(item.offerId, [...(byOffer.get(item.offerId) ?? []), item]);
  }
  return [...byOffer.entries()].flatMap(([offerId, kept]) => {
    const rows = new Map<
      string,
      { price: VariantPrice | null; stock: Record<string, StockCell> }
    >();
    const sources: string[] = [];
    const priceDrafts: Record<string, string> = {};
    const stockDrafts: Record<string, string> = {};
    const keyOfCell = new Map<string, string>();
    for (const item of kept) {
      const row = rows.get(item.variantId) ?? { price: null, stock: {} };
      const text = texts[item.key] ?? '';
      if (item.kind === 'price') {
        row.price = priceAsRead(item, currency);
        priceDrafts[item.variantId] = text;
        keyOfCell.set(`price|${item.variantId}`, item.key);
      } else if (item.sourceId !== null) {
        const cell = stockAsRead(item);
        if (cell !== null) row.stock[item.sourceId] = cell;
        if (!sources.includes(item.sourceId)) sources.push(item.sourceId);
        stockDrafts[stockKey(item.variantId, item.sourceId)] = text;
        keyOfCell.set(`stock|${stockKey(item.variantId, item.sourceId)}`, item.key);
      }
      rows.set(item.variantId, row);
    }
    const tableRows: TableRow[] = [...rows.entries()].map(([variantId, row]) => ({
      variantId,
      label: '',
      price: row.price,
      stock: row.stock,
    }));
    const plan = writesOf(
      tableRows,
      sources.map((id) => ({ id })),
      currency,
      priceDrafts,
      stockDrafts,
    );
    const invalid = plan.invalid.map((bad) => keyOfCell.get(`${bad.kind}|${bad.key}`) ?? bad.key);
    const keys = plan.writes.map((write) =>
      write.kind === 'price'
        ? (keyOfCell.get(`price|${write.variantId}`) ?? '')
        : (keyOfCell.get(`stock|${stockKey(write.variantId, write.sourceId)}`) ?? ''),
    );
    return plan.writes.length + invalid.length === 0
      ? []
      : [{ offerId, rows: tableRows, writes: plan.writes, invalid, keys }];
  });
}

/** The save bar's count: kept suggestions as the list has them, and those the seller changed. */
export function stagedCounts(
  items: readonly Suggested[],
  texts: SuggestionTexts,
  currency: string,
): { readonly suggested: number; readonly edited: number } {
  let suggested = 0;
  let edited = 0;
  for (const item of items) {
    const text = texts[item.key];
    if (text === undefined) continue;
    if (isEdited(item, text, currency)) edited += 1;
    else suggested += 1;
  }
  return { suggested, edited };
}

/** The suggestion key a save outcome's cell key names, for one Offer's plan. */
export function keyOfOutcome(plan: SuggestionPlan, cellKey: string): string | null {
  const index = plan.writes.findIndex((write) =>
    write.kind === 'price'
      ? write.variantId === cellKey
      : stockKey(write.variantId, write.sourceId) === cellKey,
  );
  if (index >= 0) return plan.keys[index] ?? null;
  // A refused field that was never sent (not valid) is named by its own key.
  return plan.invalid.includes(cellKey) ? cellKey : null;
}

/** What saving a price would do now, as the pricing preview answers it. */
export type PreviewOutcome =
  | { readonly outcome: 'accepted' | 'held' | 'unchanged' }
  | { readonly outcome: 'refused'; readonly code: string };

export interface PreviewAnswer {
  readonly lines: readonly {
    readonly offerId: string;
    readonly variantId: string;
    readonly outcome: 'accepted' | 'held' | 'unchanged' | 'refused';
    readonly code: string | null;
  }[];
}

/**
 * The preview lines for the price suggestions shown, as they are typed now: only a field that holds
 * money and was not previewed at that amount yet, at most one call's worth.
 */
export function previewLines(
  items: readonly Suggested[],
  texts: SuggestionTexts,
  currency: string,
  previewed: ReadonlySet<string>,
): { readonly offerId: string; readonly variantId: string; readonly amount: string }[] {
  const lines: { offerId: string; variantId: string; amount: string }[] = [];
  for (const item of items) {
    if (item.kind !== 'price') continue;
    const text = texts[item.key];
    if (text === undefined) continue;
    const amount = minorOf(text.trim(), currency);
    if (amount === null || previewed.has(previewId(item.key, amount))) continue;
    lines.push({ offerId: item.offerId, variantId: item.variantId, amount });
    if (lines.length >= PREVIEW_MAX_LINES) break;
  }
  return lines;
}

/** The key a preview is kept under: the suggestion and the amount it was measured at. */
export const previewId = (key: string, amount: string): string => `${key}=${amount}`;

/** The text key of a refused preview's code; the codes the page has no words for share one. */
export function previewRefusalKey(code: string): string {
  switch (code) {
    case 'pricing.offer-not-found':
    case 'pricing.amount-out-of-range':
    case 'pricing.series-retired':
    case 'pricing.regular-not-above-special':
      return code.replace(/\./g, '-');
    default:
      return 'other';
  }
}

/** A price change bigger than this share of the price now asks for a second look (bulk edit). */
export const BIG_CHANGE_PERCENT = 20;
/** Saving more values than this at once asks for a second look (bulk edit). */
export const MANY_VALUES = 50;

/** How a field differs from the value now: a percentage for a price, a count for stock. */
export type ChangeOf =
  | { readonly kind: 'percent'; readonly value: number }
  | { readonly kind: 'count'; readonly value: number };

/**
 * The change a field makes, as typed now; null when it can't be told (no value now, a price now of
 * zero, or a field that holds no valid amount). The percentage is rounded to a whole number.
 */
export function changeOf(item: Suggested, text: string, currency: string): ChangeOf | null {
  if (item.before === null) return null;
  if (item.kind === 'price') {
    const typed = minorOf(text.trim(), currency);
    const before = Number(item.before);
    if (typed === null || !(before > 0)) return null;
    return { kind: 'percent', value: Math.round(((Number(typed) - before) / before) * 100) };
  }
  const typed = text.trim();
  if (!/^\d+$/.test(typed)) return null;
  return { kind: 'count', value: Number(typed) - Number(item.before) };
}

/** Whether a field changes a price by more than {@link BIG_CHANGE_PERCENT} either way. */
export function isBigChange(item: Suggested, text: string, currency: string): boolean {
  if (item.kind !== 'price' || item.before === null) return false;
  const typed = minorOf(text.trim(), currency);
  const before = Number(item.before);
  if (typed === null || !(before > 0)) return false;
  // Unrounded, so 20.4% counts as over 20% even though it shows as +20% (Hassan, review of #1798).
  return Math.abs(Number(typed) - before) * 100 > BIG_CHANGE_PERCENT * before;
}

/** What a bulk edit's save asks the seller to look at again before anything is sent. */
export interface SecondLook {
  /** Values that would be sent. */
  readonly values: number;
  /** Price fields changing by more than 20%. */
  readonly big: number;
  /** Stock fields that take a location with stock to 0. */
  readonly toZero: number;
}

/**
 * The second look of a bulk edit's save (design section 6): more than 50 values, a price changing
 * by more than 20%, or stock taken to 0. Null when none applies and the save goes straight on.
 */
export function secondLookOf(
  items: readonly Suggested[],
  texts: SuggestionTexts,
  currency: string,
): SecondLook | null {
  let values = 0;
  let big = 0;
  let toZero = 0;
  for (const item of items) {
    const text = texts[item.key];
    if (text === undefined) continue;
    values += 1;
    if (isBigChange(item, text, currency)) big += 1;
    if (
      item.kind === 'stock' &&
      text.trim() === '0' &&
      item.before !== null &&
      Number(item.before) > 0
    )
      toZero += 1;
  }
  return values > MANY_VALUES || big > 0 || toZero > 0 ? { values, big, toZero } : null;
}

/**
 * The suggestions of a set with no source lines (a bulk edit) numbered by Offer: each Offer's
 * values get the Offer's place in the set (from 1), so the page groups them as one line each.
 */
export function numberedByOffer(items: readonly Suggested[]): Suggested[] {
  const place = new Map<string, number>();
  return items.map((item) => {
    if (!place.has(item.offerId)) place.set(item.offerId, place.size + 1);
    return { ...item, line: place.get(item.offerId) ?? null };
  });
}

/** The currency of a set's prices, from its first price value; null for a set with none. */
export function currencyOfSet(view: ChangeSetViewBody): string | null {
  for (const row of view.rows) {
    if ('amount' in row.after) return row.after.currency;
  }
  return null;
}
