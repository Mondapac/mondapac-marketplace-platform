import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { minorUnitExponent } from '@mondapac/shared-kernel';
import {
  checkMapping,
  columnLetter,
  looksLikeHeader,
  PASTED_ROWS_MAX,
  readRows,
  readTabbedText,
  suggestMapping,
  type ColumnMapping,
  type MappingFailure,
  type PastedTextFailure,
  type PriceListRow,
  type PriceTable,
  type SkippedRow,
} from '../domain/price-list';
import { MAX_CHANGE_SET_ROWS, type ProposedRow } from '../domain/change-set';
import { parseConversationId } from '../domain/conversation';
import { sellerRetentionDays } from '../domain/seller-assistant-settings';
import type { AssistantDependencies } from './assistant-dependencies';
import { createChangeSet, type ChangeSetSummary } from './change-set-flow';
import type { ConversationOwner } from './ports/conversation.repository';
import type {
  PriceListBarcodeMatch,
  OwnOfferValues,
  PriceListNameMatch,
  PriceListProduct,
  PriceListSkuMatch,
  PriceListSource,
} from './ports/price-list-source';
import {
  currentSellerSettings,
  featuresOf,
  isActingAs,
  sellerCallerOf,
} from './seller-assistant-flow';

// The price list reader and matcher (seller assistant design section 5, build phase 1, PR 5). A
// seller gives a pasted table or a CSV or XLSX file; the server reads it with code (no model),
// drops the columns it does not need, and matches each row to a PLATFORM product through the
// seller's own "Add offer" search and Offers list, with the seller's own CallContext (R3). Only
// a barcode or the seller's own SKU makes a row "matched"; a name search only gives candidates,
// which the seller confirms. The answer is for the panel to show; nothing is saved, no Offer or
// price changes (R4), and the file and its rows are not stored.

/** How many rows get a name search in one read (each is one call of the seller's own search). */
export const NAME_SEARCHES_MAX = 100;
/** How many rows get a SKU lookup in one read. */
export const SKU_LOOKUPS_MAX = 100;
/** The names of the columns of a file as text, longest first cut. */
const HEADER_CELL_MAX = 60;

export interface ReadPriceListInput {
  /** `text` is a pasted table (tabs); `file` is the base64 of a CSV or XLSX file. */
  readonly source: unknown;
  readonly text?: unknown;
  readonly data?: unknown;
  /** The seller's mapping (0-based column per role); absent means the server's guess. */
  readonly mapping?: unknown;
  /** Must be `true`: the platform's prices include GST (tax) in an inclusive Market. */
  readonly pricesIncludeTax: unknown;
  /**
   * A conversation id (a UUID the panel makes, as for a message): when given, the read also makes a
   * change set (30 minutes) of the price and stock suggestions for the Offers the seller already
   * sells. Absent: the read only shows the current values. Nothing is ever saved to an Offer.
   */
  readonly conversationId?: unknown;
}

export type PriceListFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.acting-as-refused' }
  | { readonly code: 'assistant.off' }
  | { readonly code: 'assistant.not-in-plan' }
  | { readonly code: 'assistant.feature-off' }
  | { readonly code: 'assistant.unavailable' }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  /** The seller said the prices do not include tax: the conversion needs each Offer's tax category. */
  | { readonly code: 'price-list.prices-must-include-tax' }
  | { readonly code: 'price-list.file'; readonly fileCode: string }
  | PastedTextFailure
  | MappingFailure;

export type RowMatch =
  /** A barcode or the seller's own SKU names the product: nothing to confirm. */
  | {
      readonly status: 'matched';
      readonly by: 'barcode' | 'sku';
      readonly product: PriceListProduct | null;
      readonly offerId: string | null;
    }
  /** The seller sells it already (a barcode or a SKU says so). */
  | {
      readonly status: 'already-selling';
      readonly by: 'barcode' | 'sku';
      readonly product: PriceListProduct | null;
      readonly offerId: string | null;
    }
  /** One product by name and size: preselected, the seller confirms. */
  | { readonly status: 'likely'; readonly product: PriceListProduct }
  | {
      readonly status: 'pick-one';
      readonly candidates: readonly PriceListProduct[];
      readonly total: number;
    }
  | { readonly status: 'not-on-platform' }
  | { readonly status: 'cant-sell'; readonly reason: 'not-your-categories' | 'no-activity' }
  /** Past the limit of name searches of one read; read the file again in parts. */
  | { readonly status: 'not-checked' };

/**
 * What an "already selling" row is compared with: the Offer's values now, read through the seller's
 * own pricing and inventory reads. `state` says whether a suggestion could be made at all.
 */
export interface RowCurrent {
  readonly state: 'ready' | 'not-found' | 'several-variants' | 'no-variant';
  readonly variantId: string | null;
  /** The regular price in force (minor units); null when none yet or the seller may not read it. */
  readonly priceNowMinor: string | null;
  /** The stock level when the Variant has exactly one open location; null otherwise. */
  readonly stockNow: number | null;
}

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

export interface ReadPriceListRow {
  readonly line: number;
  readonly barcode: string | null;
  readonly sku: string | null;
  readonly name: string | null;
  readonly size: string | null;
  readonly brand: string | null;
  /** Minor units of `currency` as a string, or null when the row has no price. */
  readonly priceMinor: string | null;
  readonly stock: number | null;
  readonly match: RowMatch;
  /** Only for an "already selling" row whose Offer is known; null for every other row. */
  readonly current: RowCurrent | null;
}

export interface ReadPriceListResult {
  /** The header as read (cells cut), `hasHeader` false when the first row was data. */
  readonly header: readonly string[];
  readonly hasHeader: boolean;
  readonly mapping: ColumnMapping;
  /** True when the mapping is the server's guess: show it on the card for the seller to confirm. */
  readonly mappingGuessed: boolean;
  readonly currency: string;
  readonly rows: readonly ReadPriceListRow[];
  readonly skipped: readonly SkippedRow[];
  readonly counts: Readonly<Record<MatchStatus, number>>;
  /** The change set made from the rows (`conversationId` given and something to suggest), else null. */
  readonly changeSet: ChangeSetSummary | null;
  /** Why no change set was made when one was asked for (a refusal code or `nothing-to-change`). */
  readonly changeSetNotice: string | null;
}

const invalid = (path: string, code: string): PriceListFailure => ({
  code: 'validation.failed',
  fields: [{ path, code }],
});

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
/** 5 MiB of file as base64 text, with the padding. */
const MAX_BASE64_LENGTH = Math.ceil((5 * 1024 * 1024) / 3) * 4;
const ROLE_KEYS = ['barcode', 'sku', 'name', 'size', 'brand', 'price', 'stock'] as const;

function mappingOf(raw: unknown): Result<ColumnMapping | null, PriceListFailure> {
  if (raw === undefined || raw === null) return ok(null);
  if (typeof raw !== 'object' || Array.isArray(raw)) return err(invalid('mapping', 'type'));
  const mapping: Record<string, number> = {};
  for (const [role, index] of Object.entries(raw)) {
    if (!(ROLE_KEYS as readonly string[]).includes(role)) return err(invalid('mapping', 'unknown'));
    if (typeof index !== 'number' || !Number.isInteger(index)) {
      return err(invalid(`mapping.${role}`, 'type'));
    }
    mapping[role] = index;
  }
  return ok(mapping as ColumnMapping);
}

/** The table of the input: a pasted Tab table, a pasted CSV, or the file read by catalog's reader. */
async function tableOf(
  source: PriceListSource,
  input: ReadPriceListInput,
  maxRows: number,
): Promise<Result<PriceTable, PriceListFailure>> {
  if (input.source === 'text') {
    if (typeof input.text !== 'string') return err(invalid('text', 'required'));
    const tabbed = readTabbedText(input.text);
    if (tabbed.ok) {
      return tabbed.value.rows.length > maxRows
        ? err({ code: 'price-list.too-many-rows', max: maxRows })
        : tabbed;
    }
    if (tabbed.error.code !== 'price-list.not-a-table') return tabbed;
    // No Tab: a comma table goes to the shared CSV reader (quotes), with the pasted limits.
    const bytes = Buffer.from(input.text, 'utf8');
    return fileTable(source, bytes, Math.min(maxRows, PASTED_ROWS_MAX));
  }
  if (input.source === 'file') {
    if (typeof input.data !== 'string' || input.data.length === 0) {
      return err(invalid('data', 'required'));
    }
    if (input.data.length > MAX_BASE64_LENGTH) {
      return err({ code: 'price-list.file', fileCode: 'file.too-large' });
    }
    if (input.data.length % 4 !== 0 || !BASE64.test(input.data)) {
      return err(invalid('data', 'format'));
    }
    return fileTable(source, Buffer.from(input.data, 'base64'), maxRows);
  }
  return err(invalid('source', 'enum'));
}

async function fileTable(
  source: PriceListSource,
  bytes: Uint8Array,
  maxRows: number,
): Promise<Result<PriceTable, PriceListFailure>> {
  const read = await source.readTable(bytes, maxRows);
  if (!read.ok) return err({ code: 'price-list.file', fileCode: read.error.code });
  return ok(read.value);
}

/** A table whose first row is data (no header words) gets the letters of a spreadsheet as header. */
function withHeader(table: PriceTable): { table: PriceTable; hasHeader: boolean } {
  if (looksLikeHeader(table.header)) return { table, hasHeader: true };
  const letters = table.header.map((_, index) => columnLetter(index));
  return {
    hasHeader: false,
    table: { header: letters, rows: [{ line: 1, cells: table.header }, ...table.rows] },
  };
}

const isBarcodeLike = (text: string | null): text is string =>
  text !== null && /^[0-9 -]{8,20}$/.test(text);

function productFirst<T extends { input: string }>(list: readonly T[]): Map<string, T> {
  const map = new Map<string, T>();
  for (const item of list) if (!map.has(item.input)) map.set(item.input, item);
  return map;
}

/**
 * Reads a price list and matches it. Checked first: a seller user's session, no Login-as-Seller
 * (R3), the Market's switch, the seller's plan and the `price-list` feature, the file allowance.
 * The matching runs the seller's own use cases (permission `catalog.own-product.edit`); a seller
 * without it gets `access.denied`.
 */
export async function readPriceList(
  deps: AssistantDependencies,
  context: CallContext,
  input: ReadPriceListInput,
): Promise<Result<ReadPriceListResult, PriceListFailure>> {
  const source = deps.priceLists;
  const caller = sellerCallerOf(context);
  if (caller === null) return err({ code: 'access.denied' });
  if (isActingAs(context)) return err({ code: 'access.acting-as-refused' });
  if (typeof input !== 'object' || input === null) return err(invalid('body', 'type'));
  if (input.pricesIncludeTax !== true) {
    return err(
      input.pricesIncludeTax === false
        ? { code: 'price-list.prices-must-include-tax' }
        : invalid('pricesIncludeTax', 'required'),
    );
  }
  const given = mappingOf(input.mapping);
  if (!given.ok) return given;
  const { market } = context;
  const settingsRead = await deps.unitOfWork.run(
    market,
    async () => ok((await currentSellerSettings(deps, market)).settings),
    { readOnly: true },
  );
  if (!settingsRead.ok) return err({ code: 'assistant.unavailable' });
  const settings = settingsRead.value;
  if (!settings.enabled) return err({ code: 'assistant.off' });
  // Outside any unit: the entitlement is another module's facade.
  const grant = await deps.sellerEntitlements.own(context);
  if (grant === null) return err({ code: 'assistant.not-in-plan' });
  if (!featuresOf(settings, grant).includes('price-list')) {
    return err({ code: 'assistant.feature-off' });
  }
  const maxRows = Math.min(settings.maxRowsPerFile, grant.rowsPerFile, MAX_CHANGE_SET_ROWS);

  // The file allowance: the Market's files per hour, on the shared 10-minute counter (a sixth).
  try {
    const counted = await deps.limits.count(`price-list:${caller.sellerId}`);
    const allowed = Math.max(1, Math.ceil(settings.sellerFilesPerHour / 6));
    if (counted.count > allowed) {
      return err({ code: 'request.throttled', retryAfterSeconds: counted.retryAfterSeconds });
    }
  } catch {
    return err({ code: 'assistant.unavailable' });
  }

  const read = await tableOf(source, input, maxRows);
  if (!read.ok) return read;
  const { table, hasHeader } = withHeader(read.value);
  const guessed = given.value === null;
  const mapping = given.value ?? suggestMapping(table.header);
  const checked = checkMapping(mapping, table.header.length);
  if (!checked.ok) return checked;

  let currency: string;
  let exponent: number;
  try {
    currency = source.currencyOf(market);
    exponent = minorUnitExponent(currency);
  } catch {
    return err({ code: 'assistant.unavailable' });
  }
  const { rows, skipped } = readRows(table, checked.value, exponent, maxRows);

  const matched = await matchRows(source, context, rows);
  if (!matched.ok) return matched;

  // The Offers the seller already sells: their price, version and stock now (the seller's own reads).
  const sellingIds = [
    ...new Set(
      matched.value.flatMap((match) =>
        match.status === 'already-selling' && match.offerId !== null ? [match.offerId] : [],
      ),
    ),
  ];
  const valuesRead = await source.ownOfferValues(context, sellingIds);
  if (!valuesRead.ok) return err({ code: 'assistant.unavailable' });
  const values = new Map(valuesRead.value.map((offer) => [offer.offerId, offer]));

  const counts = Object.fromEntries(MATCH_STATUSES.map((status) => [status, 0])) as Record<
    MatchStatus,
    number
  >;
  const out: ReadPriceListRow[] = rows.map((row, index) => {
    const match = matched.value[index] as RowMatch;
    counts[match.status] += 1;
    const offer =
      match.status === 'already-selling' && match.offerId !== null
        ? (values.get(match.offerId) ?? null)
        : null;
    return {
      line: row.line,
      barcode: row.barcode,
      sku: row.sku,
      name: row.name,
      size: row.size,
      brand: row.brand,
      priceMinor: row.priceMinor === null ? null : row.priceMinor.toString(),
      stock: row.stock,
      match,
      current:
        match.status === 'already-selling' && match.offerId !== null ? currentOf(offer) : null,
    };
  });

  let changeSet: ChangeSetSummary | null = null;
  let changeSetNotice: string | null = null;
  if (input.conversationId !== undefined) {
    const proposed = proposedRows(rows, matched.value, values, currency);
    const made = await makeChangeSet(deps, context, input.conversationId, currency, proposed);
    changeSet = made.changeSet;
    changeSetNotice = made.notice;
  }
  return ok({
    header: table.header.map((cell) => cell.slice(0, HEADER_CELL_MAX)),
    hasHeader,
    mapping: checked.value,
    mappingGuessed: guessed,
    currency,
    rows: out,
    skipped,
    counts,
    changeSet,
    changeSetNotice,
  });
}

/** The Variant of an Offer a list row can be compared with: only an Offer with one open Variant. */
function singleVariant(offer: OwnOfferValues | null): OwnOfferValues['variants'][number] | null {
  return offer !== null && offer.variants.length === 1 ? (offer.variants[0] ?? null) : null;
}

function currentOf(offer: OwnOfferValues | null): RowCurrent {
  if (offer === null) {
    return { state: 'not-found', variantId: null, priceNowMinor: null, stockNow: null };
  }
  if (offer.variants.length === 0) {
    return { state: 'no-variant', variantId: null, priceNowMinor: null, stockNow: null };
  }
  const variant = singleVariant(offer);
  if (variant === null) {
    return { state: 'several-variants', variantId: null, priceNowMinor: null, stockNow: null };
  }
  const only = variant.stock.length === 1 ? (variant.stock[0] ?? null) : null;
  return {
    state: 'ready',
    variantId: variant.variantId,
    priceNowMinor: variant.priceOpen ? variant.regularMinor : null,
    stockNow: only === null ? null : only.onHand,
  };
}

/**
 * The suggestions for the rows the seller already sells: the list's price and stock against the
 * Offer's values now, with the versions a save needs. A row that cannot be compared (several
 * Variants or locations, a retired price, a part the seller may not read) gets no suggestion for
 * that value: the numbers are the list's own, the engine only checks them (ADR-0019 R4).
 */
function proposedRows(
  rows: readonly PriceListRow[],
  matches: readonly RowMatch[],
  values: ReadonlyMap<string, OwnOfferValues>,
  currency: string,
): ProposedRow[] {
  const out: ProposedRow[] = [];
  rows.forEach((row, index) => {
    const match = matches[index];
    if (match?.status !== 'already-selling' || match.offerId === null) return;
    const offer = values.get(match.offerId) ?? null;
    const variant = singleVariant(offer);
    if (offer === null || variant === null) return;
    if (row.priceMinor !== null && offer.priceReadable && variant.priceOpen) {
      out.push({
        target: { kind: 'offer-price', offerId: offer.offerId, variantId: variant.variantId },
        before:
          variant.regularMinor === null ? null : { amount: BigInt(variant.regularMinor), currency },
        value: { amount: row.priceMinor, currency },
        baseVersion: variant.seriesVersion,
        sourceLine: row.line,
      });
    }
    const line = variant.stock.length === 1 ? (variant.stock[0] ?? null) : null;
    if (row.stock !== null && offer.stockReadable && line !== null) {
      out.push({
        target: {
          kind: 'offer-stock',
          offerId: offer.offerId,
          variantId: variant.variantId,
          sourceId: line.sourceId,
        },
        before: line.onHand,
        value: row.stock,
        baseVersion: line.version,
        sourceLine: row.line,
      });
    }
  });
  return out;
}

/** Makes the conversation holder (if new) and the change set; any refusal becomes a notice. */
async function makeChangeSet(
  deps: AssistantDependencies,
  context: CallContext,
  rawConversationId: unknown,
  currency: string,
  proposed: readonly ProposedRow[],
): Promise<{ changeSet: ChangeSetSummary | null; notice: string | null }> {
  const id = parseConversationId(rawConversationId);
  if (!id.ok) return { changeSet: null, notice: 'validation.failed' };
  if (proposed.length === 0) return { changeSet: null, notice: 'nothing-to-change' };
  const caller = sellerCallerOf(context);
  if (caller === null) return { changeSet: null, notice: 'access.denied' };
  const owner: ConversationOwner = {
    kind: 'seller-user',
    accountId: caller.accountId,
    sellerId: caller.sellerId,
  };
  const { market } = context;
  // The conversation holds the set (it is deleted with it); a message is not needed.
  const held = await deps.unitOfWork.run<boolean, never>(market, async () => {
    const { settings } = await currentSellerSettings(deps, market);
    const existing = await deps.conversations.find(market, id.value);
    if (existing !== null) return ok(true);
    return ok(
      await deps.conversations.create(market, {
        id: id.value,
        owner,
        turns: 0,
        retentionDays: sellerRetentionDays(settings.retention),
        startedAt: deps.clock.now(),
      }),
    );
  });
  if (!held.ok || !held.value) return { changeSet: null, notice: 'assistant.unavailable' };
  const made = await createChangeSet(deps, context, {
    conversationId: id.value,
    kind: 'price-list',
    promptVersion: 'price-list.1',
    currency,
    instruction: null,
    rows: proposed,
  });
  return made.ok
    ? { changeSet: made.value, notice: null }
    : { changeSet: null, notice: made.error.code };
}

/** Matches every row, in the design's order: barcode, then the seller's SKU, then the name. */
async function matchRows(
  source: PriceListSource,
  context: CallContext,
  rows: readonly PriceListRow[],
): Promise<Result<readonly RowMatch[], PriceListFailure>> {
  const failure = (code: string): PriceListFailure =>
    code === 'access.denied' ? { code: 'access.denied' } : { code: 'assistant.unavailable' };

  // (a) Barcodes, 200 a call.
  const barcodes = [
    ...new Set(rows.flatMap((row) => (isBarcodeLike(row.barcode) ? [row.barcode] : []))),
  ];
  const byBarcode = new Map<string, PriceListBarcodeMatch>();
  for (let start = 0; start < barcodes.length; start += 200) {
    const found = await source.matchProducts(context, {
      barcodes: barcodes.slice(start, start + 200),
      names: [],
    });
    if (!found.ok) return err(failure(found.error.code));
    for (const [key, value] of productFirst(found.value.barcodes)) byBarcode.set(key, value);
  }

  // (b) The seller's own SKU, for the rows no barcode decided.
  const barcodeDecided = (row: PriceListRow): boolean => {
    if (!isBarcodeLike(row.barcode)) return false;
    const hit = byBarcode.get(row.barcode.slice(0, 40));
    return hit !== undefined && hit.status !== 'not-found' && hit.status !== 'invalid';
  };
  const skus = [
    ...new Set(rows.flatMap((row) => (row.sku !== null && !barcodeDecided(row) ? [row.sku] : []))),
  ].slice(0, SKU_LOOKUPS_MAX);
  const bySku = new Map<string, PriceListSkuMatch>();
  if (skus.length > 0) {
    const found = await source.matchOwnSkus(context, skus);
    if (!found.ok) return err(failure(found.error.code));
    for (const hit of found.value) bySku.set(hit.sku.toLowerCase(), hit);
  }

  // (c) The name, for the rest, up to the limit of searches.
  const decidedBySku = (row: PriceListRow): boolean =>
    row.sku !== null && bySku.has(row.sku.toLowerCase());
  const names = [
    ...new Set(
      rows.flatMap((row) =>
        row.name !== null && !barcodeDecided(row) && !decidedBySku(row)
          ? [row.name.slice(0, 100)]
          : [],
      ),
    ),
  ].slice(0, NAME_SEARCHES_MAX);
  const byName = new Map<string, PriceListNameMatch>();
  if (names.length > 0) {
    const found = await source.matchProducts(context, { barcodes: [], names });
    if (!found.ok) return err(failure(found.error.code));
    for (const [key, value] of productFirst(found.value.names)) byName.set(key, value);
  }

  return ok(
    rows.map((row): RowMatch => {
      if (isBarcodeLike(row.barcode)) {
        const hit = byBarcode.get(row.barcode.slice(0, 40));
        if (hit !== undefined) {
          if (hit.status === 'found' && hit.product !== null) {
            return { status: 'matched', by: 'barcode', product: hit.product, offerId: null };
          }
          if (hit.status === 'already-selling' && hit.product !== null) {
            return {
              status: 'already-selling',
              by: 'barcode',
              product: hit.product,
              offerId: null,
            };
          }
          if (hit.status === 'not-allowed') {
            return { status: 'cant-sell', reason: 'not-your-categories' };
          }
        }
      }
      if (row.sku !== null) {
        const own = bySku.get(row.sku.toLowerCase());
        if (own !== undefined) {
          return {
            status: 'already-selling',
            by: 'sku',
            product: null,
            offerId: own.offerId,
          };
        }
      }
      if (row.name === null) return { status: 'not-on-platform' };
      const named = byName.get(row.name.slice(0, 100));
      if (named === undefined) return { status: 'not-checked' };
      if (named.notice === 'no-activity') return { status: 'cant-sell', reason: 'no-activity' };
      const [first, ...rest] = named.candidates;
      if (first === undefined) return { status: 'not-on-platform' };
      if (rest.length === 0 && named.total === 1) return { status: 'likely', product: first };
      return { status: 'pick-one', candidates: named.candidates, total: named.total };
    }),
  );
}
