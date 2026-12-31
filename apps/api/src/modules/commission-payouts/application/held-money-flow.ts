import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import { isPlatformAdminActor } from '../../../platform/authz';
import {
  buildExportFile,
  checkExportSize,
  parseExportColumns,
  parseExportFormat,
  parseExportIds,
  type ExportCell,
  type ExportFile,
  type ExportInputFailure,
  type ExportTooLarge,
  type SheetWriter,
} from '../../../platform/list-export';
import {
  heldKeys,
  listPage,
  pageWindow,
  parseListQuery,
  type ListPagingMode,
  type PermissionProbe,
} from '../../../platform/list-query';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { COMMISSION_PAYOUTS_PAYOUT_HOLD_RELEASE } from '../contracts/permissions';
import { HeldMoneyExported } from '../domain/audit';
import {
  BLOCKED_REASONS,
  HELD_EXPORT_COLUMNS,
  HELD_SCOPES,
  HELD_SORT_KEYS,
  HELD_VIEWS,
  heldRows,
  inView,
  matchesFilter,
  sortRows,
  type HeldExportColumn,
  type HeldFilter,
  type HeldReason,
  type HeldRow,
  type HeldSortKey,
  type HeldView,
} from '../domain/held-money';
import { HOLD_REASONS, isReleasableByHand } from '../domain/payout-hold';
import { decimalOf } from './admin-payout-list-flow';
import type { PayoutTermsResolver } from './payout-terms-resolver';
import type { CommissionPolicy } from './ports/commission-policy';
import type { HeldMoneyReader } from './ports/held-money.reader';
import type { OrderLabels, SellerOrderLabel } from './ports/order-labels';
import type { PayoutAccountState, PayoutAccountStates } from './ports/payout-account-states';
import type { SellerNames } from './ports/seller-names';
import type { StoreNameSearch } from './ports/store-name-search';

// The admin Held money list and its export (accounting PR 2.2; see domain/held-money.ts for what a
// row is). A read: nothing here moves money, releases a hold or reminds a seller. The rows are
// worked out in memory from the Market's active holds and blocked sellers, so every filter, sort
// and total is of the same numbers the page shows.

const logger = new Logger('HeldMoneyList');

/** Holds, and blocked sellers, read for one answer; past it the page says the list was cut. */
export const HELD_READ_LIMIT = 5000;
export const HELD_DEFAULT_PAGE_SIZE = 25;
export const HELD_MAX_PAGE_SIZE = 100;
export const HELD_SEARCH_MIN = 2;
export const HELD_SEARCH_MAX = 80;
export const HELD_EXPORT_MAX_IDS = 200;
const NAME_CHUNK = 100;
const AMOUNT = /^[0-9]{1,15}$/;
const ROW_KEY = /^(hold|seller):([0-9a-f-]{36})$/;
const HELD_REASONS: readonly HeldReason[] = [...HOLD_REASONS, ...BLOCKED_REASONS];

export interface HeldMoneyDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly reader: HeldMoneyReader;
  readonly policy: CommissionPolicy;
  readonly terms: PayoutTermsResolver;
  readonly sellerNames: SellerNames;
  readonly storeSearch: StoreNameSearch;
  readonly orderLabels: OrderLabels;
  readonly accountStates: PayoutAccountStates;
  readonly releaseProbe: PermissionProbe;
  readonly sheetWriter: SheetWriter;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

type Fields = { path: string; code: string }[];

export type HeldMoneyFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: Readonly<Fields> }
  | { readonly code: 'commission-payouts.terms-unavailable' }
  | { readonly code: 'commission-payouts.search-unavailable' };

export type HeldMoneyExportFailure =
  | HeldMoneyFailure
  | ExportInputFailure
  | ExportTooLarge
  | { readonly code: 'commission-payouts.held-money-row-not-found' };

export interface MoneyView {
  readonly amountMinor: bigint;
  readonly currency: string;
}

export interface HeldMoneyRow {
  readonly key: string;
  readonly kind: 'held' | 'blocked';
  readonly sellerId: Id<'Seller'>;
  readonly storeName: string | null;
  readonly sellerOrderId: Id<'SellerOrder'> | null;
  /** Null without ordering.order.view, or when it cannot be read. */
  readonly order: SellerOrderLabel | null;
  readonly reason: HeldReason;
  readonly amount: MoneyView;
  readonly since: Temporal.Instant;
  readonly alsoStopped: boolean;
  readonly holdId: Id<'PayoutHold'> | null;
  readonly origin: 'admin' | 'system' | null;
  readonly disputeId: string | null;
  /** The least a payout may be, for a seller below it. */
  readonly minimum: MoneyView | null;
  /** The payout account now, where the reason is the account; null when it cannot be told. */
  readonly account: PayoutAccountState | null;
  readonly actions: readonly 'release'[];
}

export interface HeldMoneyPage {
  readonly items: readonly HeldMoneyRow[];
  /** Per view, under the same search and filters. */
  readonly counts: Readonly<Record<HeldView, number>>;
  /** The money of every row the view, search and filters match. */
  readonly totalAmount: MoneyView;
  readonly total: number | null;
  readonly page: number;
  readonly pageSize: number;
  readonly paging: ListPagingMode;
  readonly hasNext: boolean;
  /** The store search matched more stores than sellers answers: narrow it. */
  readonly searchCapped: boolean;
  /** More things stop money than one answer reads: the newest are left out. */
  readonly capped: boolean;
}

type Input = Readonly<Record<string, unknown>>;

const SELECTOR_KEYS = [
  'view',
  'q',
  'sellerId',
  'reason',
  'scope',
  'from',
  'to',
  'minAmount',
  'maxAmount',
];
const LIST_KEYS = new Set([...SELECTOR_KEYS, 'sort', 'direction', 'page', 'pageSize', 'paging']);
const EXPORT_KEYS = new Set([...SELECTOR_KEYS, 'sort', 'direction', 'format', 'columns', 'ids']);

const absent = (value: unknown) => value === undefined || value === null || value === '';

interface Selector {
  readonly view: HeldView;
  readonly search: string | null;
  readonly filter: HeldFilter;
}

function selectorOf(input: Input, fields: Fields): Selector {
  const oneOf = <T extends string>(path: string, list: readonly T[]): T | null => {
    const value = input[path];
    if (absent(value)) return null;
    const found = list.find((candidate) => candidate === value);
    if (found === undefined) fields.push({ path, code: 'value' });
    return found ?? null;
  };
  const instant = (path: string): Temporal.Instant | null => {
    const value = input[path];
    if (absent(value)) return null;
    try {
      if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
        return Temporal.Instant.from(value);
      }
    } catch {
      // falls through to the refusal below
    }
    fields.push({ path, code: 'format' });
    return null;
  };
  const amount = (path: string): bigint | null => {
    const value = input[path];
    if (absent(value)) return null;
    if (typeof value === 'string' && AMOUNT.test(value)) return BigInt(value);
    fields.push({ path, code: 'format' });
    return null;
  };
  const idOf = (value: unknown): Id<'Seller'> | null => {
    const parsed = typeof value === 'string' ? parseId<'Seller'>(value.trim().toLowerCase()) : null;
    return parsed !== null && parsed.ok ? parsed.value : null;
  };

  let sellerId: Id<'Seller'> | null = null;
  if (!absent(input.sellerId)) {
    sellerId = idOf(input.sellerId);
    if (sellerId === null) fields.push({ path: 'sellerId', code: 'format' });
  }
  let search: string | null = null;
  if (!absent(input.q)) {
    const term = typeof input.q === 'string' ? input.q.trim() : '';
    const length = [...term].length;
    // Matched, never echoed or logged.
    if (length >= HELD_SEARCH_MIN && length <= HELD_SEARCH_MAX) search = term;
    else fields.push({ path: 'q', code: 'length' });
  }
  const from = instant('from');
  const to = instant('to');
  if (from !== null && to !== null && Temporal.Instant.compare(from, to) >= 0) {
    fields.push({ path: 'to', code: 'range' });
  }
  const minAmount = amount('minAmount');
  const maxAmount = amount('maxAmount');
  if (minAmount !== null && maxAmount !== null && minAmount > maxAmount) {
    fields.push({ path: 'maxAmount', code: 'range' });
  }
  return {
    view: oneOf('view', HELD_VIEWS) ?? 'all',
    search,
    filter: {
      reason: oneOf('reason', HELD_REASONS),
      scope: oneOf('scope', HELD_SCOPES),
      sellerId,
      sellerIds: null,
      sellerOrderIds: null,
      from,
      to,
      minAmount,
      maxAmount,
    },
  };
}

function unknownKeys(input: Input, known: ReadonlySet<string>): Fields {
  return Object.keys(input)
    .filter((key) => !known.has(key))
    .slice(0, 10)
    .map((path) => ({ path, code: 'unknown' }));
}

type Searched =
  | { readonly kind: 'none' }
  | { readonly kind: 'seller'; readonly sellerId: Id<'Seller'> }
  | { readonly kind: 'order'; readonly orderId: Id<'Order'> | null }
  | { readonly kind: 'stores'; readonly sellerIds: ReadonlySet<string>; readonly capped: boolean };

/**
 * What the search box means: a seller id, an order reference, else a part of a store name. Asked
 * outside the unit; a lookup that fails refuses the request instead of listing every row.
 */
async function resolveSearch(
  deps: HeldMoneyDependencies,
  context: CallContext,
  search: string | null,
): Promise<Result<Searched, HeldMoneyFailure>> {
  if (search === null) return ok({ kind: 'none' });
  const id = parseId<'Seller'>(search.toLowerCase());
  if (id.ok) return ok({ kind: 'seller', sellerId: id.value });
  try {
    const order = await deps.orderLabels.orderOf(context, search);
    if (order.kind === 'found') return ok({ kind: 'order', orderId: order.orderId });
    if (order.kind === 'unknown') return ok({ kind: 'order', orderId: null });
    const found = await deps.storeSearch.storesMatching(context, search);
    return ok({ kind: 'stores', sellerIds: new Set(found.sellerIds), capped: found.capped });
  } catch {
    logger.warn({
      msg: 'commission-payouts.held-money-search.lookup-failed',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'commission-payouts.search-unavailable' });
  }
}

interface Rows {
  /** Every row the search and filters match, of any view. */
  readonly matched: readonly HeldRow[];
  readonly capped: boolean;
}

/** Reads the Market's facts and works out the rows; call it inside a read-only unit. */
async function readRows(
  deps: HeldMoneyDependencies,
  context: CallContext,
  currency: string,
  { filter }: Selector,
  searched: Searched,
  now: Temporal.Instant,
): Promise<Rows> {
  const { market } = context;
  const holds = await deps.reader.activeHolds(market, HELD_READ_LIMIT + 1);
  const blocked = await deps.reader.blockedSellers(market, HELD_READ_LIMIT + 1);
  const readHolds = holds.slice(0, HELD_READ_LIMIT);
  const readBlocked = blocked.slice(0, HELD_READ_LIMIT);
  const whole = new Set<Id<'Seller'>>([
    ...readHolds.filter((hold) => hold.sellerOrderId === null).map((hold) => hold.sellerId),
    ...readBlocked.map((seller) => seller.sellerId),
  ]);
  const sellers = await deps.reader.sellerMoney(market, [...whole], currency);
  const orders = await deps.reader.orderMoney(
    market,
    [
      ...new Set(
        readHolds.flatMap((hold) =>
          hold.sellerOrderId === null || whole.has(hold.sellerId) ? [] : [hold.sellerOrderId],
        ),
      ),
    ],
    currency,
  );
  const rows = heldRows({ holds: readHolds, blocked: readBlocked, sellers, orders, now });
  const inOrder =
    searched.kind !== 'order'
      ? null
      : searched.orderId === null
        ? new Set<string>()
        : await deps.reader.sellerOrdersOf(market, searched.orderId);
  const all: HeldFilter = {
    ...filter,
    sellerIds: searched.kind === 'stores' ? searched.sellerIds : null,
    sellerOrderIds: inOrder,
  };
  return {
    matched: rows.filter(
      (row) =>
        matchesFilter(row, all) &&
        (searched.kind !== 'seller' || row.sellerId === searched.sellerId),
    ),
    capped: holds.length > HELD_READ_LIMIT || blocked.length > HELD_READ_LIMIT,
  };
}

/** The store names of the rows; a name that cannot be read degrades to null (the id is shown). */
async function namesOf(
  deps: HeldMoneyDependencies,
  context: CallContext,
  rows: readonly HeldRow[],
): Promise<ReadonlyMap<string, string | null>> {
  const ids = [...new Set(rows.map((row) => row.sellerId))];
  const names = new Map<string, string | null>();
  try {
    for (let at = 0; at < ids.length; at += NAME_CHUNK) {
      const found = await deps.sellerNames.storeNames(context, ids.slice(at, at + NAME_CHUNK));
      if (found === 'unavailable') break;
      for (const [id, name] of found) names.set(id, name);
    }
  } catch {
    // The names read so far are shown.
  }
  return names;
}

const labelsFor = (deps: HeldMoneyDependencies, context: CallContext, rows: readonly HeldRow[]) =>
  deps.orderLabels.labelsOf(context, {
    sellerOrderIds: rows.flatMap((row) => (row.sellerOrderId === null ? [] : [row.sellerOrderId])),
  });

const ACCOUNT_REASONS: readonly HeldReason[] = ['account-not-ready', 'cooling-off'];

async function accountsOf(
  deps: HeldMoneyDependencies,
  context: CallContext,
  rows: readonly HeldRow[],
): Promise<ReadonlyMap<string, PayoutAccountState>> {
  const ids = rows.filter((row) => ACCOUNT_REASONS.includes(row.reason)).map((row) => row.sellerId);
  if (ids.length === 0) return new Map();
  try {
    const states = await deps.accountStates.statesOf(context, [...new Set(ids)]);
    return states === 'unavailable' ? new Map() : states;
  } catch {
    return new Map();
  }
}

/**
 * The Market's held money for the admin: one page (page numbers with a total, or Previous/Next),
 * the view counts, the money the filter matches, and per row what the panel needs to say what to do.
 */
export async function listHeldMoney(
  deps: HeldMoneyDependencies,
  context: CallContext,
  input: Input,
): Promise<Result<HeldMoneyPage, HeldMoneyFailure>> {
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  const record = input ?? {};
  const fields = unknownKeys(record, LIST_KEYS);
  const selector = selectorOf(record, fields);
  const query = parseListQuery<HeldSortKey>(record, {
    sorts: HELD_SORT_KEYS,
    defaultSort: 'since',
    defaultDirection: (sort) => (sort === 'since' ? 'asc' : 'desc'),
    defaultPageSize: HELD_DEFAULT_PAGE_SIZE,
    maxPageSize: HELD_MAX_PAGE_SIZE,
    maxPage: 2 * HELD_READ_LIMIT,
  });
  if (!query.ok) fields.push(...query.error.fields);
  if (fields.length > 0 || !query.ok) return err({ code: 'validation.failed', fields });
  const settings = deps.policy.settings(context.market);
  if (settings === null) return err({ code: 'commission-payouts.terms-unavailable' });
  const { currency } = settings;
  const searched = await resolveSearch(deps, context, selector.search);
  if (!searched.ok) return searched;
  const { market } = context;
  const now = deps.clock.now();
  const { sort, direction, paging } = query.value;

  const read = await deps.unitOfWork.run<
    Rows & { readonly minimums: ReadonlyMap<string, bigint>; readonly shown: readonly HeldRow[] },
    never
  >(
    market,
    async () => {
      const rows = await readRows(deps, context, currency, selector, searched.value, now);
      const { offset, limit } = pageWindow(query.value);
      const shown = sortRows(
        rows.matched.filter((row) => inView(row, selector.view, now)),
        sort,
        direction,
      ).slice(offset, offset + limit);
      const minimums = new Map<string, bigint>();
      for (const row of shown) {
        if (row.reason !== 'below-minimum') continue;
        const terms = (await deps.terms.read(market, row.sellerId))?.at(now);
        if (terms) minimums.set(row.sellerId, terms.minimumMinor);
      }
      return ok({ ...rows, minimums, shown });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { matched, capped, minimums } = read.value;
  const inTheView = matched.filter((row) => inView(row, selector.view, now));
  const page = listPage(
    read.value.shown,
    query.value,
    paging === 'pages' ? inTheView.length : null,
  );
  const [names, labels, accounts, granted] = await Promise.all([
    namesOf(deps, context, page.items),
    labelsFor(deps, context, page.items),
    accountsOf(deps, context, page.items),
    page.items.some((row) => row.hold !== null)
      ? heldKeys(context, { [COMMISSION_PAYOUTS_PAYOUT_HOLD_RELEASE.key]: deps.releaseProbe })
      : Promise.resolve(new Set<string>()),
  ]);
  const mayRelease = granted.has(COMMISSION_PAYOUTS_PAYOUT_HOLD_RELEASE.key);
  const moneyOf = (amountMinor: bigint): MoneyView => ({ amountMinor, currency });
  return ok({
    items: page.items.map((row): HeldMoneyRow => {
      const minimum = minimums.get(row.sellerId);
      return {
        key: row.key,
        kind: row.kind,
        sellerId: row.sellerId,
        storeName: names.get(row.sellerId) ?? null,
        sellerOrderId: row.sellerOrderId,
        order:
          row.sellerOrderId === null ? null : (labels.sellerOrders.get(row.sellerOrderId) ?? null),
        reason: row.reason,
        amount: moneyOf(row.amountMinor),
        since: row.since,
        alsoStopped: row.alsoStopped,
        holdId: row.hold?.id ?? null,
        origin: row.hold?.origin ?? null,
        disputeId: row.reason === 'dispute' ? (row.hold?.sourceRef ?? null) : null,
        minimum: row.reason === 'below-minimum' && minimum !== undefined ? moneyOf(minimum) : null,
        account: ACCOUNT_REASONS.includes(row.reason) ? (accounts.get(row.sellerId) ?? null) : null,
        actions: mayRelease && row.hold !== null && isReleasableByHand(row.hold) ? ['release'] : [],
      };
    }),
    counts: Object.fromEntries(
      HELD_VIEWS.map((view) => [view, matched.filter((row) => inView(row, view, now)).length]),
    ) as Record<HeldView, number>,
    totalAmount: moneyOf(inTheView.reduce((sum, row) => sum + row.amountMinor, 0n)),
    total: page.total,
    page: page.page,
    pageSize: page.pageSize,
    paging,
    hasNext: page.hasNext,
    searchCapped: searched.value.kind === 'stores' && searched.value.capped,
    capped,
  });
}

// --- the export --------------------------------------------------------------------------------

/** The panel's words (apps/admin messages, `payouts.held-money.reason`). */
export const HELD_REASON_LABELS: Readonly<Record<HeldReason, string>> = Object.freeze({
  'account-not-ready': 'Account not ready',
  'zone-missing': 'Store time zone missing',
  'below-minimum': 'Below the minimum',
  'payouts-paused': 'Payouts paused',
  'account-under-review': 'Payout account change under review',
  'second-factor-required': 'Two-step sign-in needed',
  'business-id-recheck': 'Business number being checked',
  'cooling-off': 'Bank change waiting period',
  dispute: 'Payment disputed',
  'refund-pending': 'Refund in progress',
  'admin-review': 'Admin review',
  'bank-change': 'Bank change',
  'seller-suspended': 'Seller suspended',
});
const BASE_HEADERS = ['Seller', 'Why', 'Amount', 'Currency', 'Since (UTC)', 'Also stopped'];
const HEADERS: Readonly<Record<HeldExportColumn, string>> = {
  order: 'Order',
  scope: 'Covers',
  'placed-by': 'Placed by',
  'seller-id': 'Seller ID',
};
const PLACED_BY = { admin: 'Admin', system: 'System' } as const;

/**
 * The list as a CSV or XLSX file: the chosen `ids` (row keys, at most 200; one that is gone
 * refuses the whole file) or what the selector keys match, in the list's sort. An audit row keeps
 * the counts, never the filter.
 */
export async function exportHeldMoney(
  deps: HeldMoneyDependencies,
  context: CallContext,
  input: Input,
): Promise<Result<ExportFile, HeldMoneyExportFailure>> {
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  const record = input ?? {};
  const fields = unknownKeys(record, EXPORT_KEYS);
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  const format = parseExportFormat(record.format);
  if (!format.ok) return format;
  const columns = parseExportColumns(record.columns, HELD_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  let wanted: readonly string[] | null = null;
  if (!absent(record.ids)) {
    if (typeof record.ids !== 'string') {
      return err({ code: 'validation.failed', fields: [{ path: 'ids', code: 'type' }] });
    }
    const listed = parseExportIds(record.ids, HELD_EXPORT_MAX_IDS, (part) => {
      const key = part.trim().toLowerCase();
      const match = ROW_KEY.exec(key);
      return match !== null && parseId(match[2]!).ok ? key : null;
    });
    if (!listed.ok) return listed;
    wanted = listed.value;
  }
  // With chosen rows the selector is ignored: the panel sends its current filter along.
  const selector = selectorOf(wanted === null ? record : {}, fields);
  const query = parseListQuery<HeldSortKey>(
    { sort: record.sort, direction: record.direction },
    {
      sorts: HELD_SORT_KEYS,
      defaultSort: 'since',
      defaultDirection: (sort) => (sort === 'since' ? 'asc' : 'desc'),
      defaultPageSize: HELD_DEFAULT_PAGE_SIZE,
      maxPageSize: HELD_MAX_PAGE_SIZE,
      maxPage: 1,
    },
  );
  if (!query.ok) fields.push(...query.error.fields);
  if (fields.length > 0 || !query.ok) return err({ code: 'validation.failed', fields });
  const settings = deps.policy.settings(context.market);
  if (settings === null) return err({ code: 'commission-payouts.terms-unavailable' });
  const { currency } = settings;
  const searched = await resolveSearch(deps, context, selector.search);
  if (!searched.ok) return searched;
  if (searched.value.kind === 'stores' && searched.value.capped) {
    return err({ code: 'validation.failed', fields: [{ path: 'q', code: 'too-broad' }] });
  }
  const { market } = context;
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run<Rows, never>(
    market,
    async () => ok(await readRows(deps, context, currency, selector, searched.value, now)),
    { readOnly: true },
  );
  if (!read.ok) return read;

  let rows: readonly HeldRow[];
  if (wanted !== null) {
    const byKey = new Map(read.value.matched.map((row) => [row.key, row]));
    rows = wanted.flatMap((key) => byKey.get(key) ?? []);
    if (rows.length !== wanted.length) {
      return err({ code: 'commission-payouts.held-money-row-not-found' });
    }
  } else {
    // A cut list would be a file that says it is everything.
    if (read.value.capped) return err({ code: 'batch.too-large', max: HELD_READ_LIMIT });
    rows = sortRows(
      read.value.matched.filter((row) => inView(row, selector.view, now)),
      query.value.sort,
      query.value.direction,
    );
    const size = checkExportSize(rows.length, rows.length);
    if (!size.ok) return size;
  }
  const chosen = columns.value;
  const [names, labels] = await Promise.all([
    namesOf(deps, context, rows),
    chosen.includes('order')
      ? labelsFor(deps, context, rows)
      : Promise.resolve({ sellerOrders: new Map<string, SellerOrderLabel>() }),
  ]);
  const cellOf = (column: HeldExportColumn, row: HeldRow): ExportCell => {
    switch (column) {
      case 'order':
        return row.sellerOrderId === null
          ? ''
          : (labels.sellerOrders.get(row.sellerOrderId)?.reference ?? row.sellerOrderId);
      case 'scope':
        return row.sellerOrderId === null ? 'Whole seller' : 'One order';
      case 'placed-by':
        return row.hold === null ? '' : PLACED_BY[row.hold.origin];
      case 'seller-id':
        return row.sellerId;
    }
  };
  const audited = await deps.unitOfWork.run<true, never>(market, async () => {
    await deps.audit.record(
      context,
      HeldMoneyExported.entry('held-money', {
        after: {
          format: format.value,
          rowCount: rows.length,
          selection: wanted === null ? 'filter' : 'rows',
        },
      }),
    );
    return ok(true);
  });
  if (!audited.ok) return audited;
  const cells: readonly (readonly ExportCell[])[] = [
    [...BASE_HEADERS, ...chosen.map((column) => HEADERS[column])],
    ...rows.map((row) => [
      names.get(row.sellerId) ?? `Seller ${row.sellerId}`,
      HELD_REASON_LABELS[row.reason],
      decimalOf(row.amountMinor, currency),
      currency,
      row.since.toString(),
      row.alsoStopped ? 'Yes' : 'No',
      ...chosen.map((column) => cellOf(column, row)),
    ]),
  ];
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'held-money',
      sheetName: 'Held money',
      day: now.toString().slice(0, 10),
      groups: (async function* () {
        yield await Promise.resolve(cells);
      })(),
      sheetWriter: deps.sheetWriter,
    }),
  );
}
