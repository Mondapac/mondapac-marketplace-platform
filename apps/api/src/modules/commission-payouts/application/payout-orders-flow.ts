import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result, Temporal } from '@mondapac/shared-kernel';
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
  listPage,
  MAX_LIST_PAGE,
  pageWindow,
  parseListQuery,
  type ListPage,
  type ListQuerySpec,
} from '../../../platform/list-query';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  matches,
  PAYOUT_ORDER_EXPORT_COLUMNS,
  PAYOUT_ORDER_SORT_KEYS,
  PAYOUT_ORDER_VIEWS,
  payoutOrderOf,
  sortOrders,
  totalOf,
  inView,
  type BreakdownEntry,
  type CommissionRateRange,
  type PayoutOrder,
  type PayoutOrderExportColumn,
  type PayoutOrderFilter,
  type PayoutOrderRowAction,
  type PayoutOrderSortKey,
  type PayoutOrderTotals,
  type PayoutOrderView,
} from '../domain/payout-breakdown';
import { listedState } from '../domain/admin-payout-list';
import type { Payout, PayoutItem } from '../domain/payout';
import { isKnownZone } from '../domain/payout-schedule';
import { decimalOf, STATE_LABELS } from './admin-payout-list-flow';
import { STATUS_LABELS } from './own-payout-list-flow';
import { SELLER_STATUS, ownView, type OwnPayoutDetailView } from './payout-seller-flow';
import type { OrderLabels, SellerOrderLabel } from './ports/order-labels';
import type { SellerPayoutAccess } from './ports/payout-gateways';
import type { PayoutOrderReader } from './ports/payout-order.reader';
import type { PayoutRepository } from './ports/payout.repository';
import type { SellerNames } from './ports/seller-names';
import { sellerIdOf } from './rate-flow';
import {
  instantWindow,
  oneOf,
  sortOf,
  unknownKey,
  SELLER_PAGE_EXPORT_MAX_IDS,
  type Fields,
  type Input,
} from './seller-page-lists-flow';

// The orders of one payout (accounting PR 2.4): what each order gave (sales, delivery, commission,
// refunds, net) as a super list, its export, and the payout's statement as a file. An admin reads
// any payout of the Market, a seller its own; a voided payout never happened for the seller. The
// breakdown is worked out from the ledger on every read, so nothing new is stored. Read only.

export interface PayoutOrdersDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly payouts: Pick<
    PayoutRepository,
    'find' | 'findWithItems' | 'countItems' | 'hasCommissionInvoice'
  >;
  readonly entries: PayoutOrderReader;
  readonly orderLabels: OrderLabels;
  readonly sellerNames: SellerNames;
  readonly access: Pick<SellerPayoutAccess, 'zones'>;
  readonly sheetWriter: SheetWriter;
  readonly clock: Clock;
}

export type PayoutOrdersFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  /** Unknown, another Market's, another seller's or (for a seller) voided: byte-identical. */
  | { readonly code: 'commission-payouts.payout-not-found' }
  /** A chosen order is not in this payout. */
  | { readonly code: 'commission-payouts.payout-order-not-found' }
  /** The typed reference could not be looked up: refused, never every order. */
  | { readonly code: 'commission-payouts.search-unavailable' }
  | { readonly code: 'commission-payouts.unavailable' };

export type PayoutOrdersExportFailure = PayoutOrdersFailure | ExportInputFailure | ExportTooLarge;

export interface PayoutOrderRow extends Omit<PayoutOrder, 'orderId'> {
  /** Null with the reference. */
  readonly orderId: Id<'Order'> | null;
  /** `MP-7K3D-9QXA-2`; null when the reader may not see orders or it cannot be read. */
  readonly reference: string | null;
  readonly actions: readonly PayoutOrderRowAction[];
}

export interface PayoutOrdersPage extends ListPage<PayoutOrderRow> {
  readonly currency: string;
  /** Over every order of the payout, whatever the filter. */
  readonly totals: PayoutOrderTotals;
  /** Kept against what the seller owed, and what is transferred. */
  readonly netted: bigint;
  readonly transfer: bigint;
  /** Orders per view that the date and amount filters match, whatever the search. */
  readonly counts: Readonly<Record<PayoutOrderView, number>>;
  /** The same with no filter at all. */
  readonly wholeCounts: Readonly<Record<PayoutOrderView, number>>;
}

export const PAYOUT_ORDER_EXPORT_MAX_IDS = SELLER_PAGE_EXPORT_MAX_IDS;
/** Orders named by one lookup of the exports (ordering answers 500 at a time). */
const EXPORT_CHUNK = 500;
const AMOUNT = /^[0-9]{1,15}$/;
const QUERY_MAX = 64;

const SELECTOR_KEYS = ['view', 'q', 'from', 'to', 'minAmount', 'maxAmount'];
const LIST_KEYS = new Set([
  'payoutId',
  ...SELECTOR_KEYS,
  'sort',
  'direction',
  'page',
  'pageSize',
  'paging',
]);
const LIST_SPEC: ListQuerySpec<PayoutOrderSortKey> = {
  sorts: PAYOUT_ORDER_SORT_KEYS,
  defaultSort: 'paid',
  defaultPageSize: 25,
  maxPageSize: 100,
  maxPage: MAX_LIST_PAGE,
};
const EXPORT_KEYS = new Set([
  'payoutId',
  'format',
  'columns',
  'ids',
  ...SELECTOR_KEYS,
  'sort',
  'direction',
]);
const STATEMENT_KEYS = new Set(['payoutId', 'format']);

/** Who reads: an admin any payout of the Market, a seller session its own seller's. */
export type Reader =
  { readonly kind: 'admin' } | { readonly kind: 'seller'; readonly sellerId: string };

/** The caller as the use case's audience; null for anyone else, whatever keys they hold. */
function readerOf(context: CallContext, audience: Reader['kind']): Reader | null {
  const { actor } = context;
  if (actor.kind !== 'authenticated' || actor.population !== audience) return null;
  if (audience === 'admin') return { kind: 'admin' };
  const sellerId = sellerIdOf(actor.sellerId);
  return sellerId === null ? null : { kind: 'seller', sellerId };
}

const invalid = (path: string, code: string) =>
  err({ code: 'validation.failed' as const, fields: [{ path, code }] });

interface LoadedPayout {
  readonly payout: Payout;
  readonly orders: readonly PayoutOrder[];
}

/** The payout with every order broken down, for a reader who may see it. */
async function loadPayout(
  deps: PayoutOrdersDependencies,
  context: CallContext,
  reader: Reader,
  payoutId: unknown,
): Promise<Result<LoadedPayout, PayoutOrdersFailure>> {
  const id = typeof payoutId === 'string' ? parseId<'Payout'>(payoutId) : null;
  if (id === null || !id.ok) return invalid('payoutId', 'format');
  const { market } = context;
  return deps.unitOfWork.run<LoadedPayout, PayoutOrdersFailure>(
    market,
    async () => {
      // Whose payout it is comes first: nothing of it is read for a caller who may not see it.
      const header = await deps.payouts.find(market, id.value);
      const found =
        header === null || !mayRead(reader, header)
          ? null
          : await deps.payouts.findWithItems(market, id.value);
      if (found === null) return err({ code: 'commission-payouts.payout-not-found' });
      const { payout, items } = found;
      const itemOf = new Map<string, PayoutItem>(items.map((item) => [item.sellerOrderId, item]));
      const made = new Map<string, PayoutOrder>();
      const chunks = deps.entries.entriesOf(
        market,
        payout.sellerId,
        payout.currency,
        items.map((item) => item.sellerOrderId),
      );
      for await (const chunk of chunks) {
        const byOrder = new Map<string, BreakdownEntry[]>();
        for (const entry of chunk) {
          const rows = byOrder.get(entry.sellerOrderId);
          if (rows === undefined) byOrder.set(entry.sellerOrderId, [entry]);
          else rows.push(entry);
        }
        for (const [sellerOrderId, rows] of byOrder) {
          const item = itemOf.get(sellerOrderId);
          if (item !== undefined)
            made.set(sellerOrderId, payoutOrderOf(item, payout.createdAt, rows));
        }
      }
      return ok({
        payout,
        orders: items.map(
          (item) => made.get(item.sellerOrderId) ?? payoutOrderOf(item, payout.createdAt, []),
        ),
      });
    },
    { readOnly: true },
  );
}

const mayRead = (reader: Reader, payout: Payout): boolean =>
  reader.kind === 'admin' ||
  (payout.sellerId === reader.sellerId && SELLER_STATUS[listedState(payout)] !== null);

/** One payout for a reader who may see it, inside an open unit; for anyone else as if it did not exist. */
export async function findReadablePayout(
  deps: { readonly payouts: Pick<PayoutRepository, 'find'> },
  context: CallContext,
  audience: Reader['kind'],
  payoutId: unknown,
): Promise<Result<Payout, PayoutOrdersFailure>> {
  const reader = readerOf(context, audience);
  if (reader === null) return err({ code: 'access.denied' });
  const id = typeof payoutId === 'string' ? parseId<'Payout'>(payoutId) : null;
  if (id === null || !id.ok) return invalid('payoutId', 'format');
  const payout = await deps.payouts.find(context.market, id.value);
  return payout === null || !mayRead(reader, payout)
    ? err({ code: 'commission-payouts.payout-not-found' })
    : ok(payout);
}

/** The filter keys that need no lookup: shared with the saved filters. */
function selectorOf(fields: Fields, input: Input): Omit<PayoutOrderFilter, 'id' | 'orderId'> {
  const view = oneOf(fields, 'view', input.view, PAYOUT_ORDER_VIEWS) ?? 'all';
  const { from, to } = instantWindow(fields, input);
  const amount = (path: 'minAmount' | 'maxAmount'): bigint | null => {
    const value = input[path];
    if (value === undefined || value === '') return null;
    if (typeof value === 'string' && AMOUNT.test(value)) return BigInt(value);
    fields.push({ path, code: 'format' });
    return null;
  };
  const minNet = amount('minAmount');
  const maxNet = amount('maxAmount');
  if (minNet !== null && maxNet !== null && minNet > maxNet) {
    fields.push({ path: 'maxAmount', code: 'range' });
  }
  return { view, from, to, minNet, maxNet };
}

type Search = Pick<PayoutOrderFilter, 'id' | 'orderId'>;

/**
 * `q`: an order or seller order id, or an order reference as people type it. Null when no order
 * has the reference: the list is then empty. Never echoed or logged.
 */
async function searchOf(
  deps: PayoutOrdersDependencies,
  context: CallContext,
  value: unknown,
): Promise<Result<Search | null, PayoutOrdersFailure>> {
  if (value === undefined || value === '') return ok({ id: null, orderId: null });
  if (typeof value !== 'string' || value.length > QUERY_MAX) return invalid('q', 'format');
  const text = value.trim();
  const id = parseId<'Order'>(text.toLowerCase());
  if (id.ok) return ok({ id: id.value, orderId: null });
  let found;
  try {
    found = await deps.orderLabels.orderOf(context, text);
  } catch {
    return err({ code: 'commission-payouts.search-unavailable' });
  }
  switch (found.kind) {
    case 'found':
      return ok({ id: null, orderId: found.orderId });
    case 'unknown':
      return ok(null);
    // Without the key to see orders only an id can be searched, as for any other text.
    case 'not-allowed':
    case 'not-reference':
      return invalid('q', 'format');
  }
}

const rowsOf = (
  orders: readonly PayoutOrder[],
  labels: ReadonlyMap<string, SellerOrderLabel>,
): readonly PayoutOrderRow[] =>
  orders.map((order) => {
    const reference = labels.get(order.sellerOrderId)?.reference ?? null;
    // A reader who may not see orders gets no id of one either, as on the payout itself.
    return reference === null
      ? { ...order, orderId: null, reference, actions: [] }
      : { ...order, reference, actions: ['open-order'] };
  });

const countsOf = (orders: readonly PayoutOrder[]): Readonly<Record<PayoutOrderView, number>> => {
  const countOf = (view: PayoutOrderView) => orders.filter((order) => inView(order, view)).length;
  return { all: orders.length, refunded: countOf('refunded'), other: countOf('other') };
};

/** One payout's orders as a compact super list, with the totals over every order. */
export async function listPayoutOrders(
  deps: PayoutOrdersDependencies,
  context: CallContext,
  audience: Reader['kind'],
  input: Input,
): Promise<Result<PayoutOrdersPage, PayoutOrdersFailure>> {
  const reader = readerOf(context, audience);
  if (reader === null) return err({ code: 'access.denied' });
  const fields: Fields = [];
  const key = unknownKey(input, LIST_KEYS);
  if (key !== null) fields.push({ path: key, code: 'unknown' });
  const selector = selectorOf(fields, input);
  const query = parseListQuery(input, LIST_SPEC);
  if (!query.ok) fields.push(...query.error.fields);
  if (!query.ok || fields.length > 0) return err({ code: 'validation.failed', fields });
  const sort = { key: query.value.sort, direction: query.value.direction };
  // The payout first: whether it exists for this reader never depends on the search.
  const loaded = await loadPayout(deps, context, reader, input.payoutId);
  if (!loaded.ok) return loaded;
  const search = await searchOf(deps, context, input.q);
  if (!search.ok) return search;
  const { payout, orders } = loaded.value;
  const found = search.value;
  const matching =
    found === null
      ? []
      : sortOrders(
          orders.filter((order) => matches(order, { ...selector, ...found })),
          sort,
        );
  const { offset, limit } = pageWindow(query.value);
  const { items: shown, ...page } = listPage(
    matching.slice(offset, offset + limit),
    query.value,
    matching.length,
  );
  const labels = await deps.orderLabels.labelsOf(context, {
    sellerOrderIds: shown.map((order) => order.sellerOrderId),
  });
  return ok({
    currency: payout.currency,
    ...page,
    items: rowsOf(shown, labels.sellerOrders),
    totals: totalOf(orders),
    netted: payout.netted,
    transfer: payout.transfer,
    counts: countsOf(
      orders.filter((order) =>
        matches(order, { ...selector, view: 'all', id: null, orderId: null }),
      ),
    ),
    wholeCounts: countsOf(orders),
  });
}

/** One of the signed-in seller's payouts, for the page its orders are on. */
export async function viewOwnPayout(
  deps: PayoutOrdersDependencies,
  context: CallContext,
  input: { readonly payoutId: unknown },
): Promise<Result<OwnPayoutDetailView, PayoutOrdersFailure>> {
  return deps.unitOfWork.run<OwnPayoutDetailView, PayoutOrdersFailure>(
    context.market,
    async () => {
      const found = await findReadablePayout(deps, context, 'seller', input?.payoutId);
      if (!found.ok) return found;
      const payout = found.value;
      return ok({
        ...ownView(payout),
        orderCount: await deps.payouts.countItems(context.market, payout.id),
        hasTaxInvoice: await deps.payouts.hasCommissionInvoice(context.market, payout.id),
      });
    },
    { readOnly: true },
  );
}

// The files ----------------------------------------------------------------------------------------

/**
 * An amount in a file. A negative one is a number, not text: the formula guard of a CSV file quotes
 * a text that starts with a minus, and a spreadsheet would then not add it up.
 */
function amountCell(amount: bigint | null, currency: string): ExportCell {
  if (amount === null) return null;
  const text = decimalOf(amount, currency);
  return amount < 0n && amount > -BigInt(Number.MAX_SAFE_INTEGER) ? Number(text) : text;
}

const percent = (bps: number): string => `${bps / 100}%`;
/** The stored rate, "15%", or the range when the order's lines carry several, "10% to 15%". */
export const rateText = (rate: CommissionRateRange | null): string | null =>
  rate === null
    ? null
    : rate.minBps === rate.maxBps
      ? percent(rate.minBps)
      : `${percent(rate.minBps)} to ${percent(rate.maxBps)}`;

/** An instant in the file's zone, ISO 8601 with its offset. */
const zonedText = (instant: Temporal.Instant | null, zone: string): string | null =>
  instant === null
    ? null
    : instant.toZonedDateTimeISO(zone).toString({ timeZoneName: 'never', smallestUnit: 'second' });

/**
 * The store's own zone, for the dates of a file. A store with no approved zone gets UTC, as the
 * Earnings page shows it. A zone that cannot be read refuses a seller's file, and gives an admin
 * UTC, as the other admin files have.
 */
async function fileZone(
  deps: PayoutOrdersDependencies,
  context: CallContext,
  reader: Reader,
  sellerId: Id<'Seller'>,
): Promise<string | null> {
  const zones = await deps.access.zones(context, [sellerId]);
  if (zones === 'unavailable') return reader.kind === 'admin' ? 'UTC' : null;
  const found = zones.get(sellerId);
  return found === undefined || found.provisional || !isKnownZone(found.zone) ? 'UTC' : found.zone;
}

const BASE_HEADERS = [
  'Order',
  'Sales',
  'Delivery',
  'Commission',
  'Refunds',
  'Net',
  'Currency',
] as const;
const HEADERS: Readonly<Record<PayoutOrderExportColumn, string>> = {
  paid: 'Paid on',
  rate: 'Commission rate',
  other: 'Other',
  'order-id': 'Order ID',
};

function cellOf(
  column: PayoutOrderExportColumn,
  order: PayoutOrder,
  reference: string | null,
  currency: string,
  zone: string,
): ExportCell {
  switch (column) {
    case 'paid':
      return zonedText(order.paidAt, zone);
    case 'rate':
      return rateText(order.rate);
    case 'other':
      return amountCell(order.sums?.other ?? null, currency);
    // Without the reference the reader may not see orders, so no id of one either.
    case 'order-id':
      return reference === null ? null : order.orderId;
  }
}

/** The orders' lines of a file, named 500 at a time. */
async function* orderLines(
  deps: PayoutOrdersDependencies,
  context: CallContext,
  orders: readonly PayoutOrder[],
  lineOf: (order: PayoutOrder, reference: string | null) => readonly ExportCell[],
): AsyncGenerator<readonly (readonly ExportCell[])[]> {
  for (let start = 0; start < orders.length; start += EXPORT_CHUNK) {
    const chunk = orders.slice(start, start + EXPORT_CHUNK);
    const labels = await deps.orderLabels.labelsOf(context, {
      sellerOrderIds: chunk.map((order) => order.sellerOrderId),
    });
    yield chunk.map((order) =>
      lineOf(order, labels.sellerOrders.get(order.sellerOrderId)?.reference ?? null),
    );
  }
}

const dayOf = (deps: PayoutOrdersDependencies, zone: string): string =>
  deps.clock.now().toZonedDateTimeISO(zone).toPlainDate().toString();

/**
 * The orders of one payout as a CSV or XLSX file: the chosen `ids` (seller order ids, at most 200;
 * one that is not in the payout refuses the whole file) or what the selector keys match, at most
 * 10,000, in the list's sort. With `ids` the selector keys are ignored.
 */
export async function exportPayoutOrders(
  deps: PayoutOrdersDependencies,
  context: CallContext,
  audience: Reader['kind'],
  input: Input,
): Promise<Result<ExportFile, PayoutOrdersExportFailure>> {
  const reader = readerOf(context, audience);
  if (reader === null) return err({ code: 'access.denied' });
  const key = unknownKey(input, EXPORT_KEYS);
  if (key !== null) return invalid(key, 'unknown');
  const format = parseExportFormat(input.format);
  if (!format.ok) return format;
  const columns = parseExportColumns(input.columns, PAYOUT_ORDER_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  let wanted: readonly Id<'SellerOrder'>[] | null = null;
  const fields: Fields = [];
  const sort: { key: PayoutOrderSortKey; direction: 'asc' | 'desc' } = {
    key: 'paid',
    direction: 'desc',
  };
  let selector: Omit<PayoutOrderFilter, 'id' | 'orderId'> | null = null;
  if (input.ids !== undefined && input.ids !== '') {
    if (typeof input.ids !== 'string') return invalid('ids', 'type');
    const listed = parseExportIds(input.ids, PAYOUT_ORDER_EXPORT_MAX_IDS, (part) => {
      const parsed = parseId<'SellerOrder'>(part.trim().toLowerCase());
      return parsed.ok ? parsed.value : null;
    });
    if (!listed.ok) return listed;
    wanted = listed.value;
  } else {
    selector = selectorOf(fields, input);
    sortOf(fields, input, PAYOUT_ORDER_SORT_KEYS, sort);
    if (fields.length > 0) return err({ code: 'validation.failed', fields });
  }
  const loaded = await loadPayout(deps, context, reader, input.payoutId);
  if (!loaded.ok) return loaded;
  const { payout, orders } = loaded.value;
  let chosen: readonly PayoutOrder[];
  if (wanted !== null) {
    const byId = new Map(orders.map((order) => [order.sellerOrderId, order]));
    chosen = wanted.flatMap((id) => byId.get(id) ?? []);
    if (chosen.length !== wanted.length) {
      return err({ code: 'commission-payouts.payout-order-not-found' });
    }
  } else {
    const search = await searchOf(deps, context, input.q);
    if (!search.ok) return search;
    const found = search.value;
    chosen =
      found === null || selector === null
        ? []
        : sortOrders(
            orders.filter((order) => matches(order, { ...selector, ...found })),
            sort,
          );
    const size = checkExportSize(chosen.length, chosen.length);
    if (!size.ok) return size;
  }
  const zone = await fileZone(deps, context, reader, payout.sellerId);
  if (zone === null) return err({ code: 'commission-payouts.unavailable' });
  const { currency } = payout;
  const extra = columns.value;
  async function* groups(): AsyncGenerator<readonly (readonly ExportCell[])[]> {
    yield [[...BASE_HEADERS, ...extra.map((column) => HEADERS[column])]];
    yield* orderLines(deps, context, chosen, (order, reference) => [
      reference ?? order.sellerOrderId,
      ...partCells(order, currency),
      currency,
      ...extra.map((column) => cellOf(column, order, reference, currency, zone!)),
    ]);
  }
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'payout-orders',
      sheetName: 'Orders',
      day: dayOf(deps, zone),
      groups: groups(),
      sheetWriter: deps.sheetWriter,
    }),
  );
}

/** Sales, delivery, commission, refunds and net; the parts are empty when they are not known. */
const partCells = (order: PayoutOrder, currency: string): readonly ExportCell[] => [
  amountCell(order.sums?.sales ?? null, currency),
  amountCell(order.sums?.delivery ?? null, currency),
  amountCell(order.sums?.commission ?? null, currency),
  amountCell(order.sums?.refunds ?? null, currency),
  amountCell(order.net, currency),
];

const STATEMENT_HEADERS = [
  'Order',
  'Paid on',
  'Sales',
  'Delivery',
  'Commission rate',
  'Commission',
  'Refunds',
  'Other',
  'Net',
] as const;

/**
 * The statement of one payout as a CSV or XLSX file: whose it is, when and in what state, every
 * order with its parts, the total, what was kept against what the seller owed and the transfer. It
 * always holds the whole payout (no cap: a statement with orders missing would not add up). It is
 * the same document for the seller and for an admin, but for a few words and the part of a split.
 */
export async function payoutStatement(
  deps: PayoutOrdersDependencies,
  context: CallContext,
  audience: Reader['kind'],
  input: Input,
): Promise<Result<ExportFile, PayoutOrdersExportFailure>> {
  const reader = readerOf(context, audience);
  if (reader === null) return err({ code: 'access.denied' });
  const key = unknownKey(input, STATEMENT_KEYS);
  if (key !== null) return invalid(key, 'unknown');
  const format = parseExportFormat(input.format);
  if (!format.ok) return format;
  const loaded = await loadPayout(deps, context, reader, input.payoutId);
  if (!loaded.ok) return loaded;
  const { payout, orders } = loaded.value;
  const [zone, names] = await Promise.all([
    fileZone(deps, context, reader, payout.sellerId),
    deps.sellerNames.storeNames(context, [payout.sellerId]),
  ]);
  if (zone === null) return err({ code: 'commission-payouts.unavailable' });
  const { currency, split } = payout;
  const store = names === 'unavailable' ? null : (names.get(payout.sellerId) ?? null);
  const status = SELLER_STATUS[listedState(payout)];
  const state =
    reader.kind === 'admin' || status === null ? STATE_LABELS[payout.state] : STATUS_LABELS[status];
  const forSeller = reader.kind === 'seller';
  const totals = totalOf(orders);
  const money = (amount: bigint) => amountCell(amount, currency);
  async function* groups(): AsyncGenerator<readonly (readonly ExportCell[])[]> {
    yield [
      ['Payout statement', 'Not a tax invoice'],
      ['Store', store ?? payout.sellerId],
      ['Payout ID', payout.id],
      // How a payout is cut is not shown to the seller (design 4.13).
      ...(split === null || forSeller ? [] : [['Part', `${split.partNo} of ${split.partCount}`]]),
      ['Status', state],
      ['Payout on', zonedText(payout.slotAt, zone!)],
      ['Currency', currency],
      [],
      [...STATEMENT_HEADERS],
    ];
    yield* orderLines(
      deps,
      context,
      sortOrders(orders, { key: 'paid', direction: 'asc' }),
      (order, reference) => [
        reference ?? order.sellerOrderId,
        zonedText(order.paidAt, zone!),
        amountCell(order.sums?.sales ?? null, currency),
        amountCell(order.sums?.delivery ?? null, currency),
        rateText(order.rate),
        amountCell(order.sums?.commission ?? null, currency),
        amountCell(order.sums?.refunds ?? null, currency),
        amountCell(order.sums?.other ?? null, currency),
        money(order.net),
      ],
    );
    const blank = (count: number): ExportCell[] => Array.from({ length: count }, () => null);
    yield [
      [
        'Total',
        null,
        money(totals.sales),
        money(totals.delivery),
        null,
        money(totals.commission),
        money(totals.refunds),
        money(totals.other),
        money(totals.net),
      ],
      [
        payout.netted < 0n
          ? `Added: ${forSeller ? 'we owed you this from earlier payouts' : 'owed to the seller from earlier payouts'}`
          : forSeller
            ? 'Kept against what you owed'
            : 'Kept against what the seller owes',
        ...blank(7),
        money(-payout.netted),
      ],
      ['Transfer', ...blank(7), money(payout.transfer)],
      ...(totals.withoutParts === 0
        ? []
        : [[`Orders with only a net amount: ${totals.withoutParts}`]]),
    ];
  }
  return ok(
    buildExportFile({
      format: format.value,
      baseName: `payout-statement-${payout.id.slice(-8)}`,
      sheetName: 'Statement',
      day: payout.slotAt.toZonedDateTimeISO(zone).toPlainDate().toString(),
      groups: groups(),
      sheetWriter: deps.sheetWriter,
    }),
  );
}
