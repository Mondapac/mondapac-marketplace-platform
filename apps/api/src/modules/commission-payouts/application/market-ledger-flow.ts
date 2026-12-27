import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  buildExportFile,
  checkExportSize,
  LIST_EXPORT_MAX_ROWS,
  parseExportColumns,
  parseExportFormat,
  parseExportIds,
  type ExportCell,
  type ExportFile,
  type ExportInputFailure,
  type ExportTooLarge,
  type SheetWriter,
} from '../../../platform/list-export';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { isCredit, LEDGER_KINDS, type LedgerEntry, type LedgerKind } from '../domain/ledger';
import { isShortWindow, type MarketLedgerFilter } from '../domain/market-ledger-list';
import {
  LEDGER_EXPORT_COLUMNS,
  LEDGER_SORT_KEYS,
  type LedgerExportColumn,
  type LedgerListCursor,
  type LedgerSort,
} from '../domain/seller-page-lists';
import { ORDER_REFERENCE } from './admin-dispute-list-flow';
import { decimalOf } from './admin-payout-list-flow';
import type { MarketLedgerReader } from './ports/market-ledger.reader';
import type { OrderLabels, OrderLabelsAnswer } from './ports/order-labels';
import type { SellerNames } from './ports/seller-names';
import type { StoreNameSearch } from './ports/store-name-search';
import {
  cursorOf,
  decodeLedgerCursor,
  EXPORT_CHUNK,
  idOf,
  KIND_LABELS,
  LEDGER_DEFAULT_LIMIT,
  LEDGER_DEFAULT_PAGE_SIZE,
  LEDGER_HEADERS,
  ledgerCell,
  ledgerSelectorOf,
  pagingOf,
  SELLER_PAGE_EXPORT_MAX_IDS,
  sortOf,
  unknownKey,
  type Fields,
  type Input,
} from './seller-page-lists-flow';

// The Market-wide Ledger page (accounting plan 2.3): the ledger rows of every seller, and their
// export. A read: nothing here writes, and no route changes or deletes a ledger row.
//
// The ledger is the largest table of the module, so what a request may ask depends on whether it
// is bounded: a recorded window of at most 31 days, one seller, or one order. A bounded list has
// page numbers with a total, every sort and every filter. Without a bound it is newest recorded
// first with Previous/Next, and only the side may narrow it: a rare kind, an amount or a store
// search could walk every row of the Market before a page is full (Mojtaba).

const logger = new Logger('MarketLedger');

export interface MarketLedgerDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly ledger: MarketLedgerReader;
  /** Ordering's references: the name of each order, and the search by one. */
  readonly orderLabels: OrderLabels;
  readonly sellerNames: SellerNames;
  readonly storeSearch: StoreNameSearch;
  readonly sheetWriter: SheetWriter;
  readonly clock: Clock;
}

export type MarketLedgerFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  | { readonly code: 'commission-payouts.search-unavailable' }
  | { readonly code: 'commission-payouts.ledger-entry-not-found' };

export type MarketLedgerExportFailure = MarketLedgerFailure | ExportInputFailure | ExportTooLarge;

export interface MarketLedgerRow {
  readonly entryId: Id<'LedgerEntry'>;
  readonly sellerId: Id<'Seller'>;
  /** Null when sellers cannot name the store. */
  readonly storeName: string | null;
  readonly orderId: Id<'Order'>;
  /** `MP-7K3D-9QXA`; null without the key to see orders, or when ordering cannot name it. */
  readonly orderReference: string | null;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerOrderReference: string | null;
  readonly orderLineId: Id<'OrderLine'> | null;
  /** One of `LEDGER_KINDS`, or a kind a newer version wrote. */
  readonly kind: string;
  /** Null for a kind this version does not know: it is never guessed. */
  readonly direction: 'credit' | 'debit' | null;
  readonly amount: bigint;
  readonly currency: string;
  readonly rateBps: number | null;
  readonly baseAmount: bigint | null;
  readonly rewardAmount: bigint | null;
  readonly sourceId: string | null;
  readonly occurredAt: Temporal.Instant;
  readonly recordedAt: Temporal.Instant;
}

export interface MarketLedgerPage {
  readonly entries: readonly MarketLedgerRow[];
  readonly nextCursor: string | null;
  /** Page numbers: the total, the page and its size. Previous/Next: total and page are null. */
  readonly total: number | null;
  readonly page: number | null;
  readonly pageSize: number;
}

export const LEDGER_SEARCH_MIN = 2;
export const LEDGER_SEARCH_MAX = 80;
/** Store names sellers answers per call. */
const NAMES_PER_CALL = 100;

const SELECTOR_KEYS = [
  'kind',
  'side',
  'q',
  'search',
  'sellerId',
  'from',
  'to',
  'minAmount',
  'maxAmount',
];
const LIST_KEYS = new Set([
  ...SELECTOR_KEYS,
  'sort',
  'direction',
  'page',
  'pageSize',
  'cursor',
  'limit',
]);
const EXPORT_KEYS = new Set(['format', 'columns', 'ids', ...SELECTOR_KEYS, 'sort', 'direction']);

const isAdmin = (context: CallContext) =>
  context.actor.kind === 'authenticated' && context.actor.population === 'admin';

interface Selector {
  /** The filter without the parts that are looked up (a store search, an order reference). */
  readonly filter: MarketLedgerFilter;
  readonly search: string | null;
  readonly orderReference: string | null;
  readonly bounded: boolean;
}

function selectorOf(fields: Fields, input: Input): Selector {
  const selector = ledgerSelectorOf(fields, input);
  // Matched, never echoed or logged.
  const typed = typeof input.q === 'string' ? input.q.trim() : '';
  const orderReference = ORDER_REFERENCE.test(typed) ? typed : null;
  const reference = orderReference === null ? idOf<'Order'>(fields, 'q', input.q) : null;
  const sellerId = idOf<'Seller'>(fields, 'sellerId', input.sellerId);
  let search: string | null = null;
  if (input.search !== undefined && input.search !== '') {
    const text = typeof input.search === 'string' ? input.search.trim() : '';
    const length = [...text].length;
    if (length >= LEDGER_SEARCH_MIN && length <= LEDGER_SEARCH_MAX) search = text;
    else fields.push({ path: 'search', code: 'length' });
  }
  const bounded =
    isShortWindow(selector.from, selector.to) ||
    sellerId !== null ||
    reference !== null ||
    orderReference !== null;
  if (!bounded) {
    for (const path of ['kind', 'search', 'minAmount', 'maxAmount']) {
      if (input[path] !== undefined && input[path] !== '') {
        fields.push({ path, code: 'needs-bound' });
      }
    }
  }
  return {
    filter: { ...selector, reference, sellerIds: sellerId === null ? null : [sellerId] },
    search,
    orderReference,
    bounded,
  };
}

function lookupFailed(context: CallContext, msg: string) {
  logger.warn({
    msg,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return err({ code: 'commission-payouts.search-unavailable' } as const);
}

/**
 * The filter with its lookups done, before the read unit; null when nothing can match. Both fail
 * closed: a lookup that failed refuses the request, it never lists other rows.
 */
async function resolve(
  deps: MarketLedgerDependencies,
  context: CallContext,
  { filter, search, orderReference }: Selector,
): Promise<Result<MarketLedgerFilter | null, MarketLedgerFailure>> {
  let sellerIds = filter.sellerIds;
  if (search !== null) {
    try {
      const found = await deps.storeSearch.storesMatching(context, search);
      // More stores match than sellers answers: a list of some of them would mislead.
      if (found.capped) {
        return err({ code: 'validation.failed', fields: [{ path: 'search', code: 'too-broad' }] });
      }
      sellerIds = found.sellerIds.filter((id) => sellerIds === null || sellerIds.includes(id));
    } catch {
      return lookupFailed(context, 'commission-payouts.market-ledger-search.lookup-failed');
    }
  }
  let reference = filter.reference;
  if (orderReference !== null) {
    try {
      const found = await deps.orderLabels.orderOf(context, orderReference);
      if (found.kind === 'not-reference' || found.kind === 'not-allowed') {
        const code = found.kind === 'not-allowed' ? 'not-allowed' : 'format';
        return err({ code: 'validation.failed', fields: [{ path: 'q', code }] });
      }
      if (found.kind === 'unknown') return ok(null);
      reference = found.orderId;
    } catch {
      return lookupFailed(context, 'commission-payouts.market-ledger-reference.lookup-failed');
    }
  }
  if (sellerIds !== null && sellerIds.length === 0) return ok(null);
  return ok({ ...filter, sellerIds, reference });
}

async function storeNamesOf(
  deps: MarketLedgerDependencies,
  context: CallContext,
  entries: readonly LedgerEntry[],
): Promise<ReadonlyMap<Id<'Seller'>, string | null>> {
  const ids = [...new Set(entries.map((entry) => entry.sellerId))];
  const names = new Map<Id<'Seller'>, string | null>();
  for (let start = 0; start < ids.length; start += NAMES_PER_CALL) {
    try {
      const some = await deps.sellerNames.storeNames(
        context,
        ids.slice(start, start + NAMES_PER_CALL),
      );
      // A name that cannot be read degrades to the id; the row is shown all the same.
      if (some !== 'unavailable') for (const [id, name] of some) names.set(id, name);
    } catch {
      // as above
    }
  }
  return names;
}

const labelsOf = (
  deps: MarketLedgerDependencies,
  context: CallContext,
  entries: readonly LedgerEntry[],
): Promise<OrderLabelsAnswer> =>
  deps.orderLabels.labelsOf(context, {
    orderIds: [...new Set(entries.map((entry) => entry.orderId))],
    sellerOrderIds: [...new Set(entries.map((entry) => entry.sellerOrderId))],
  });

const isKnown = (kind: string): kind is LedgerKind =>
  (LEDGER_KINDS as readonly string[]).includes(kind);

const directionOf = (kind: string): 'credit' | 'debit' | null =>
  !isKnown(kind) ? null : isCredit(kind) ? 'credit' : 'debit';

/**
 * The Market's ledger rows: one page with its total (page numbers) or its next cursor
 * (Previous/Next), with the store name and the order references of each row (advisory).
 */
export async function listMarketLedger(
  deps: MarketLedgerDependencies,
  context: CallContext,
  input: Input,
): Promise<Result<MarketLedgerPage, MarketLedgerFailure>> {
  if (!isAdmin(context)) return err({ code: 'access.denied' });
  const fields: Fields = [];
  const key = unknownKey(input ?? {}, LIST_KEYS);
  if (key !== null) fields.push({ path: key, code: 'unknown' });
  const selector = selectorOf(fields, input);
  const asked: Record<string, unknown> = { ...input };
  if (!selector.bounded && input.cursor === undefined && input.limit === undefined) {
    for (const path of ['page', 'pageSize', 'sort', 'direction']) {
      if (input[path] !== undefined) fields.push({ path, code: 'needs-bound' });
      delete asked[path];
    }
    asked.limit = LEDGER_DEFAULT_LIMIT;
  }
  const { paging, sort } = pagingOf<LedgerSort['key'], LedgerListCursor>(
    fields,
    asked,
    LEDGER_SORT_KEYS,
    { sort: 'recorded', pageSize: LEDGER_DEFAULT_PAGE_SIZE },
    decodeLedgerCursor,
  );
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  const resolved = await resolve(deps, context, selector);
  if (!resolved.ok) return resolved;
  const filter = resolved.value;
  const answer = {
    page: paging.kind === 'pages' ? paging.page : null,
    pageSize: paging.kind === 'pages' ? paging.pageSize : paging.limit,
  };
  if (filter === null) {
    return ok({
      ...answer,
      entries: [],
      nextCursor: null,
      total: paging.kind === 'pages' ? 0 : null,
    });
  }
  const read = await deps.unitOfWork.run<
    {
      readonly entries: readonly LedgerEntry[];
      readonly total: number | null;
      readonly nextCursor: string | null;
    },
    MarketLedgerFailure
  >(
    context.market,
    async () => {
      const { market } = context;
      if (paging.kind === 'prev-next') {
        // One row more than asked tells whether a next page exists.
        const rows = await deps.ledger.page(
          market,
          filter,
          sort,
          0,
          paging.limit + 1,
          paging.after,
        );
        const entries = rows.slice(0, paging.limit);
        const last = entries[entries.length - 1];
        return ok({
          entries,
          total: null,
          nextCursor:
            rows.length > paging.limit && last !== undefined
              ? cursorOf(last.recordedAt, last.id)
              : null,
        });
      }
      const entries = await deps.ledger.page(
        market,
        filter,
        sort,
        (paging.page - 1) * paging.pageSize,
        paging.pageSize,
      );
      return ok({ entries, total: await deps.ledger.count(market, filter), nextCursor: null });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { entries, total, nextCursor } = read.value;
  const [names, labels] = await Promise.all([
    storeNamesOf(deps, context, entries),
    labelsOf(deps, context, entries),
  ]);
  return ok({
    ...answer,
    total,
    nextCursor,
    entries: entries.map((entry) => ({
      entryId: entry.id,
      sellerId: entry.sellerId,
      storeName: names.get(entry.sellerId) ?? null,
      orderId: entry.orderId,
      orderReference: labels.orders.get(entry.orderId) ?? null,
      sellerOrderId: entry.sellerOrderId,
      sellerOrderReference: labels.sellerOrders.get(entry.sellerOrderId)?.reference ?? null,
      orderLineId: entry.orderLineId,
      kind: entry.kind,
      direction: directionOf(entry.kind),
      amount: entry.amount.amount,
      currency: entry.amount.currency,
      rateBps: entry.rateBps,
      baseAmount: entry.baseAmount,
      rewardAmount: entry.rewardAmount ?? null,
      sourceId: entry.sourceId,
      occurredAt: entry.occurredAt,
      recordedAt: entry.recordedAt,
    })),
  });
}

const BASE_HEADERS = [
  'Recorded (UTC)',
  'Kind',
  'Direction',
  'Amount',
  'Currency',
  'Seller',
  'Seller ID',
  'Order reference',
  'Order ID',
  'Seller order ID',
] as const;

/**
 * The Market's ledger rows as a CSV or XLSX file: the chosen `ids` (at most 200; an id that is not
 * a row of the Market refuses the whole request) or what the selector keys match, at most 10,000,
 * in the list's sort. The filter rules are the list's. A match over the cap is refused without a
 * total: nothing is counted for it. With `ids` the selector keys are ignored.
 */
export async function exportMarketLedger(
  deps: MarketLedgerDependencies,
  context: CallContext,
  input: Input,
): Promise<Result<ExportFile, MarketLedgerExportFailure>> {
  if (!isAdmin(context)) return err({ code: 'access.denied' });
  const key = unknownKey(input ?? {}, EXPORT_KEYS);
  if (key !== null) {
    return err({ code: 'validation.failed', fields: [{ path: key, code: 'unknown' }] });
  }
  const format = parseExportFormat(input.format);
  if (!format.ok) return format;
  const columns = parseExportColumns(input.columns, LEDGER_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const ids =
    input.ids !== undefined && input.ids !== ''
      ? await chosenIds(deps, context, input.ids)
      : await matchingIds(deps, context, input);
  if (!ids.ok) return ids;
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'ledger',
      sheetName: 'Ledger',
      day: deps.clock.now().toString().slice(0, 10),
      groups: exportRows(deps, context, ids.value, columns.value),
      sheetWriter: deps.sheetWriter,
    }),
  );
}

async function chosenIds(
  deps: MarketLedgerDependencies,
  context: CallContext,
  value: unknown,
): Promise<Result<readonly Id<'LedgerEntry'>[], MarketLedgerExportFailure>> {
  if (typeof value !== 'string') {
    return err({ code: 'validation.failed', fields: [{ path: 'ids', code: 'type' }] });
  }
  const listed = parseExportIds(value, SELLER_PAGE_EXPORT_MAX_IDS, (part) => {
    const parsed = parseId<'LedgerEntry'>(part.trim().toLowerCase());
    return parsed.ok ? parsed.value : null;
  });
  if (!listed.ok) return listed;
  const found = await readByIds(deps, context, listed.value);
  if (!found.ok) return found;
  const known = new Set(found.value.map((entry) => entry.id));
  return listed.value.some((id) => !known.has(id))
    ? err({ code: 'commission-payouts.ledger-entry-not-found' })
    : ok(listed.value);
}

async function matchingIds(
  deps: MarketLedgerDependencies,
  context: CallContext,
  input: Input,
): Promise<Result<readonly Id<'LedgerEntry'>[], MarketLedgerExportFailure>> {
  const fields: Fields = [];
  const selector = selectorOf(fields, input);
  const sort: { key: LedgerSort['key']; direction: 'asc' | 'desc' } = {
    key: 'recorded',
    direction: 'desc',
  };
  sortOf(fields, input, LEDGER_SORT_KEYS, sort);
  // The one order of an unbounded list may be named: the panel sends the order on screen.
  if (!selector.bounded && (sort.key !== 'recorded' || sort.direction !== 'desc')) {
    fields.push({ path: 'sort', code: 'needs-bound' });
  }
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  const resolved = await resolve(deps, context, selector);
  if (!resolved.ok) return resolved;
  const filter = resolved.value;
  if (filter === null) return ok([]);
  const picked = await deps.unitOfWork.run<readonly Id<'LedgerEntry'>[], MarketLedgerFailure>(
    context.market,
    async () => ok(await deps.ledger.ids(context.market, filter, sort, LIST_EXPORT_MAX_ROWS + 1)),
    { readOnly: true },
  );
  if (!picked.ok) return picked;
  const size = checkExportSize(picked.value.length);
  return size.ok ? picked : size;
}

const readByIds = (
  deps: MarketLedgerDependencies,
  context: CallContext,
  ids: readonly Id<'LedgerEntry'>[],
) =>
  deps.unitOfWork.run<readonly LedgerEntry[], MarketLedgerFailure>(
    context.market,
    async () => ok(await deps.ledger.byIds(context.market, ids)),
    { readOnly: true },
  );

async function* exportRows(
  deps: MarketLedgerDependencies,
  context: CallContext,
  ids: readonly Id<'LedgerEntry'>[],
  columns: readonly LedgerExportColumn[],
): AsyncGenerator<readonly (readonly ExportCell[])[]> {
  yield [[...BASE_HEADERS, ...columns.flatMap((column) => LEDGER_HEADERS[column])]];
  for (let start = 0; start < ids.length; start += EXPORT_CHUNK) {
    const chunk = ids.slice(start, start + EXPORT_CHUNK);
    const read = await readByIds(deps, context, chunk);
    if (!read.ok) throw new Error('commission-payouts.market-ledger-export: the read failed');
    const [names, labels] = await Promise.all([
      storeNamesOf(deps, context, read.value),
      labelsOf(deps, context, read.value),
    ]);
    const byId = new Map(read.value.map((entry) => [entry.id, entry]));
    yield chunk.flatMap((id) => {
      const entry = byId.get(id);
      if (entry === undefined) return [];
      const direction = directionOf(entry.kind);
      return [
        [
          entry.recordedAt.toString(),
          isKnown(entry.kind) ? KIND_LABELS[entry.kind] : `Unknown kind: ${String(entry.kind)}`,
          direction === null ? 'Not known' : direction === 'credit' ? 'Credit' : 'Debit',
          decimalOf(entry.amount.amount, entry.amount.currency),
          entry.amount.currency,
          names.get(entry.sellerId) ?? '',
          entry.sellerId,
          labels.orders.get(entry.orderId) ?? '',
          entry.orderId,
          entry.sellerOrderId,
          ...columns.map((column) => ledgerCell(column, entry)),
        ],
      ];
    });
  }
}
