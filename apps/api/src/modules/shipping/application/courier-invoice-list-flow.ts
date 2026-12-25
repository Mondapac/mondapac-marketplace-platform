import { Readable } from 'node:stream';
import { err, minorUnitExponent, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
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
} from '../../../platform/list-export';
import {
  listPage,
  listQueryInvalid,
  MAX_PAGED_ROWS,
  pageWindow,
  parseListQuery,
  type ListPage,
  type ListQuery,
  type ListQueryFailure,
  type SortDirection,
} from '../../../platform/list-query';
import {
  COURIER_CHARGE_KINDS,
  type CourierInvoice,
  type CourierInvoiceLine,
  type InvoiceLineGst,
} from '../domain/courier-invoice';
import {
  COURIER_INVOICE_FILE_LIMITS,
  isCalendarDay,
  type FieldIssue,
} from '../domain/courier-invoice-file';
import {
  decidedProblems,
  fleetsNamed,
  INVOICE_DIFFERENCES,
  INVOICE_LINE_DECISIONS,
  INVOICE_LINE_SORTS,
  INVOICE_LINE_VIEWS,
  INVOICE_SORTS,
  INVOICE_VIEWS,
  lineViewCounts,
  openDisputes,
  type InvoiceLineFilter,
  type InvoiceLineSort,
  type InvoiceLineView,
  type InvoiceListFilter,
  type InvoiceSort,
  type InvoiceView,
} from '../domain/courier-invoice-list';
import { FLEET_CODES, isFleetCode, type FleetCode } from '../domain/fleet';
import type { CourierInvoiceDependencies } from './shipping-dependencies';

// The Invoices tab, the check page of one invoice and their exports. Reads only.

export type InvoiceQuery = Readonly<Record<string, unknown>>;

export type InvoiceListFailure =
  | { readonly code: 'access.denied' }
  | ListQueryFailure
  | { readonly code: 'shipping.courier-invoice-not-found' };

export type InvoiceExportFailure = InvoiceListFailure | ExportInputFailure | ExportTooLarge;

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
const MAX_TEXT_CHARS = 60;
/** Chosen rows one export may name: the selection of a page. */
export const INVOICE_EXPORT_MAX_IDS = 200;
/** Rows per chunk of a file. */
const EXPORT_CHUNK = 500;

export const INVOICE_FILTER_KEYS = ['fleet', 'issuedFrom', 'issuedTo', 'difference'] as const;
export const INVOICE_LINE_FILTER_KEYS = ['kind', 'decision'] as const;
const PAGE_KEYS = ['sort', 'direction', 'page', 'pageSize', 'paging'];

const absent = (value: unknown): boolean => value === undefined || value === '';

function oneOf<T extends string>(
  query: InvoiceQuery,
  path: string,
  list: readonly T[],
  issues: FieldIssue[],
): T | null {
  const value = query[path];
  if (absent(value)) return null;
  const found = list.find((candidate) => candidate === value);
  if (found === undefined) issues.push({ path, code: 'value' });
  return found ?? null;
}

/** The search text; matched, never echoed or logged. */
function textOf(query: InvoiceQuery, issues: FieldIssue[]): string | null {
  const value = query['q'];
  if (absent(value)) return null;
  const text = typeof value === 'string' ? value.trim() : '';
  if (text !== '' && text.length <= MAX_TEXT_CHARS && !/\p{C}/u.test(text)) return text;
  issues.push({ path: 'q', code: 'format' });
  return null;
}

function dayOf(query: InvoiceQuery, path: string, issues: FieldIssue[]): string | null {
  const value = query[path];
  if (absent(value)) return null;
  if (typeof value === 'string' && isCalendarDay(value)) return value;
  issues.push({ path, code: 'format' });
  return null;
}

/** The view, search and filters of the Invoices tab, for the list, its export and saved filters. */
export function parseInvoiceFilter(query: InvoiceQuery, issues: FieldIssue[]): InvoiceListFilter {
  const text = textOf(query, issues);
  const issuedFrom = dayOf(query, 'issuedFrom', issues);
  const issuedTo = dayOf(query, 'issuedTo', issues);
  if (issuedFrom !== null && issuedTo !== null && issuedFrom > issuedTo) {
    issues.push({ path: 'issuedTo', code: 'range' });
  }
  const fleet = absent(query['fleet']) ? null : query['fleet'];
  if (fleet !== null && !isFleetCode(fleet)) issues.push({ path: 'fleet', code: 'value' });
  return {
    view: oneOf(query, 'view', INVOICE_VIEWS, issues) ?? 'all',
    text,
    namedFleets: text === null ? [] : fleetsNamed(text, FLEET_CODES),
    fleet: isFleetCode(fleet) ? fleet : null,
    issuedFrom,
    issuedTo,
    difference: oneOf(query, 'difference', INVOICE_DIFFERENCES, issues),
  };
}

/** The view, search and filters of an invoice's lines, for the list, its export and a bulk decision. */
export const parseInvoiceLineFilter = (
  query: InvoiceQuery,
  issues: FieldIssue[],
): InvoiceLineFilter => ({
  view: oneOf(query, 'view', INVOICE_LINE_VIEWS, issues) ?? 'problems',
  text: textOf(query, issues),
  kind: oneOf(query, 'kind', COURIER_CHARGE_KINDS, issues),
  decision: oneOf(query, 'decision', INVOICE_LINE_DECISIONS, issues),
});

const SORTING = {
  invoices: { sorts: INVOICE_SORTS, defaultSort: 'issued' as InvoiceSort },
  // The order of the file unless the admin sorts it.
  lines: {
    sorts: INVOICE_LINE_SORTS,
    defaultSort: 'row' as InvoiceLineSort,
    defaultDirection: (sort: InvoiceLineSort): SortDirection => (sort === 'row' ? 'asc' : 'desc'),
  },
};

/** The closed query of a list or an export: an unknown key is refused by name. */
function parseQuery<F, S extends string>(
  query: InvoiceQuery,
  known: readonly string[],
  parseFilter: (query: InvoiceQuery, issues: FieldIssue[]) => F,
  sorting: {
    readonly sorts: readonly S[];
    readonly defaultSort: S;
    readonly defaultDirection?: (sort: S) => SortDirection;
  },
): Result<{ readonly filter: F; readonly list: ListQuery<S> }, ListQueryFailure> {
  if (typeof query !== 'object' || query === null || Array.isArray(query)) {
    return listQueryInvalid('query', 'type');
  }
  const unknown = Object.keys(query).find((key) => !known.includes(key));
  if (unknown !== undefined) return listQueryInvalid(unknown.slice(0, 64), 'unknown');
  const issues: FieldIssue[] = [];
  const filter = parseFilter(query, issues);
  if (issues.length > 0) return err({ code: 'validation.failed', fields: issues });
  const list = parseListQuery(query, {
    ...sorting,
    defaultPageSize: DEFAULT_PAGE_SIZE,
    maxPageSize: MAX_PAGE_SIZE,
    maxPage: MAX_PAGED_ROWS,
  });
  if (!list.ok) return list;
  if (list.value.page * list.value.pageSize > MAX_PAGED_ROWS) {
    return listQueryInvalid('page', 'too-deep');
  }
  return ok({ filter, list: list.value });
}

const INVOICE_KEYS = ['view', 'q', ...INVOICE_FILTER_KEYS];
const LINE_KEYS = ['view', 'q', ...INVOICE_LINE_FILTER_KEYS];

export interface CourierInvoicePage extends ListPage<CourierInvoice> {
  /** The Market's currency: what the total of a new invoice is typed in. */
  readonly currency: string;
  /** The fleets an invoice can be added for; the test fleet only where the Market enables it. */
  readonly fleets: readonly FleetCode[];
  readonly counts: Readonly<Record<InvoiceView, number>>;
}

export interface CourierInvoiceLinePage extends ListPage<CourierInvoiceLine> {
  readonly currency: string;
  readonly counts: Readonly<Record<InvoiceLineView, number>>;
}

const invoicedFleets = (
  { fleets }: Pick<CourierInvoiceDependencies, 'fleets'>,
  market: MarketContext,
): readonly FleetCode[] =>
  FLEET_CODES.filter((code) => {
    const gateway = fleets.get(code);
    return gateway !== undefined && (code !== 'fake_test' || gateway.capabilities(market) !== null);
  });

/** `shipping.list-courier-invoices`: one page of the Invoices tab with the count of each tab. */
export async function listCourierInvoices(
  deps: CourierInvoiceDependencies,
  { market }: CallContext,
  query: InvoiceQuery,
): Promise<Result<CourierInvoicePage, InvoiceListFailure>> {
  const parsed = parseQuery(
    query,
    [...INVOICE_KEYS, ...PAGE_KEYS],
    parseInvoiceFilter,
    SORTING.invoices,
  );
  if (!parsed.ok) return parsed;
  const { filter, list } = parsed.value;
  return deps.unitOfWork.run<CourierInvoicePage, InvoiceListFailure>(
    market,
    async () => {
      const rows = await deps.invoiceLists.invoices(market, filter, list, pageWindow(list));
      const statuses = await deps.invoiceLists.countByStatus(market);
      const total =
        list.paging === 'pages' ? await deps.invoiceLists.countInvoices(market, filter) : null;
      const [open, confirmed, voided] = (['open', 'confirmed', 'voided'] as const).map(
        (status) => statuses.get(status) ?? 0,
      ) as [number, number, number];
      return ok({
        ...listPage(rows, list, total),
        currency: deps.policy.currency(market),
        fleets: invoicedFleets(deps, market),
        counts: { all: open + confirmed + voided, 'not-finished': open, confirmed, voided },
      });
    },
    { readOnly: true },
  );
}

const NOT_FOUND = { code: 'shipping.courier-invoice-not-found' } as const;

/** The invoice of the path, inside a read unit; another Market's one is simply not found. */
async function invoiceOf(
  deps: CourierInvoiceDependencies,
  market: MarketContext,
  invoiceId: unknown,
): Promise<Result<CourierInvoice, typeof NOT_FOUND>> {
  const id = typeof invoiceId === 'string' ? parseId<'CourierInvoice'>(invoiceId) : null;
  if (id === null || !id.ok) return err(NOT_FOUND);
  const [invoice] = await deps.invoiceLists.invoicesByIds(market, [id.value]);
  return invoice === undefined ? err(NOT_FOUND) : ok(invoice);
}

export interface CourierInvoiceDetail {
  readonly invoice: CourierInvoice;
  /** The lines of each tab of the check page. */
  readonly counts: Readonly<Record<InvoiceLineView, number>>;
  /** The problem lines with a decision. */
  readonly decidedCount: number;
  /** The disputed lines nobody settled yet, before and after Confirm. */
  readonly disputedCount: number;
  /** The GST its lines state; an unknown one is counted, never taken as zero. */
  readonly lineGst: InvoiceLineGst;
  /**
   * Live deliveries of this fleet booked in the invoice's days that no invoice bills; null when the
   * days are not known or the invoice is voided.
   */
  readonly notOnInvoiceCount: number | null;
}

/** `shipping.view-courier-invoice`: the header of the check page. */
export function viewCourierInvoice(
  deps: CourierInvoiceDependencies,
  { market }: CallContext,
  invoiceId: unknown,
): Promise<Result<CourierInvoiceDetail, InvoiceListFailure>> {
  return deps.unitOfWork.run<CourierInvoiceDetail, InvoiceListFailure>(
    market,
    async () => {
      const found = await invoiceOf(deps, market, invoiceId);
      if (!found.ok) return found;
      const invoice = found.value;
      const tallies = await deps.invoiceLists.tally(market, invoice.id);
      return ok({
        invoice,
        counts: lineViewCounts(tallies),
        decidedCount: decidedProblems(tallies),
        disputedCount: openDisputes(tallies),
        lineGst: await deps.invoiceLists.lineGst(market, invoice.id),
        notOnInvoiceCount: await unbilled(deps, market, invoice),
      });
    },
    { readOnly: true },
  );
}

async function unbilled(
  deps: CourierInvoiceDependencies,
  market: MarketContext,
  { fleet, status, periodFrom, periodTo }: CourierInvoice,
): Promise<number | null> {
  if (status === 'voided' || periodFrom === null || periodTo === null) return null;
  // Whole days of the Market: a day of 23 or 25 hours keeps its own length.
  const startOf = (day: Temporal.PlainDate) =>
    day.toZonedDateTime(deps.policy.timeZone(market)).toInstant();
  return deps.invoiceLists.countUnbilled(
    market,
    fleet,
    startOf(Temporal.PlainDate.from(periodFrom)),
    startOf(Temporal.PlainDate.from(periodTo).add({ days: 1 })),
  );
}

/** `shipping.list-courier-invoice-lines`: one page of an invoice's lines. */
export async function listCourierInvoiceLines(
  deps: CourierInvoiceDependencies,
  { market }: CallContext,
  { invoiceId, query }: { readonly invoiceId: unknown; readonly query: InvoiceQuery },
): Promise<Result<CourierInvoiceLinePage, InvoiceListFailure>> {
  const parsed = parseQuery(
    query,
    [...LINE_KEYS, ...PAGE_KEYS],
    parseInvoiceLineFilter,
    SORTING.lines,
  );
  if (!parsed.ok) return parsed;
  const { filter, list } = parsed.value;
  return deps.unitOfWork.run<CourierInvoiceLinePage, InvoiceListFailure>(
    market,
    async () => {
      const invoice = await invoiceOf(deps, market, invoiceId);
      if (!invoice.ok) return invoice;
      const { id, currency } = invoice.value;
      const rows = await deps.invoiceLists.lines(market, id, filter, list, pageWindow(list));
      const tallies = await deps.invoiceLists.tally(market, id);
      const total =
        list.paging === 'pages' ? await deps.invoiceLists.countLines(market, id, filter) : null;
      return ok({ ...listPage(rows, list, total), currency, counts: lineViewCounts(tallies) });
    },
    { readOnly: true },
  );
}

// The exports

/** Minor units as a plain decimal of the currency (`-1340` AUD is `-13.40`); null is an empty cell. */
export function decimalOf(minor: bigint | null, currency: string): string {
  if (minor === null) return '';
  const digits = minorUnitExponent(currency);
  const text = (minor < 0n ? -minor : minor).toString().padStart(digits + 1, '0');
  const amount = digits === 0 ? text : `${text.slice(0, -digits)}.${text.slice(-digits)}`;
  return minor < 0n ? `-${amount}` : amount;
}

const FLEET_NAMES: Readonly<Record<FleetCode, string>> = {
  mondapac_drive: 'MondaPac Drive',
  uber_direct: 'Uber Direct',
  zoom2u: 'Zoom2u',
  doordash_drive: 'DoorDash Drive',
  auspost: 'Australia Post',
  fake_test: 'Test courier',
};
const STATUS_NAMES = { open: 'Not finished', confirmed: 'Confirmed', voided: 'Voided' } as const;
/** `price-different` is `Price different`. */
const worded = (code: string) => (code[0] ?? '').toUpperCase() + code.slice(1).replaceAll('-', ' ');

interface Column<Row> {
  readonly header: string;
  readonly cell: (row: Row, currency: string) => ExportCell;
}

/** Columns that are always in the file, then the ones the admin may leave out. */
interface ExportSpec<Row, C extends string> {
  readonly name: string;
  readonly sheetName: string;
  readonly fixed: readonly Column<Row>[];
  readonly optional: Readonly<Record<C, Column<Row>>>;
}

export const INVOICE_EXPORT_COLUMNS = [
  'deliveries-from',
  'deliveries-to',
  'issued',
  'file-total',
  'estimate',
  'unknown-estimates',
  'lines',
  'to-decide',
  'added',
] as const;

const INVOICE_EXPORT: ExportSpec<CourierInvoice, (typeof INVOICE_EXPORT_COLUMNS)[number]> = {
  name: 'courier-invoices',
  sheetName: 'Courier invoices',
  fixed: [
    { header: 'Invoice', cell: (row) => row.number },
    { header: 'Courier', cell: (row) => FLEET_NAMES[row.fleet] },
    { header: 'Invoice total', cell: (row) => decimalOf(row.totalMinor, row.currency) },
    {
      header: 'Difference from estimate',
      cell: (row) => decimalOf(row.totalMinor - row.estimateMinor, row.currency),
    },
    { header: 'Currency', cell: (row) => row.currency },
    { header: 'Status', cell: (row) => STATUS_NAMES[row.status] },
  ],
  optional: {
    'deliveries-from': { header: 'Deliveries from', cell: (row) => row.periodFrom ?? '' },
    'deliveries-to': { header: 'Deliveries to', cell: (row) => row.periodTo ?? '' },
    issued: { header: 'Invoice date', cell: (row) => row.issuedOn },
    'file-total': {
      header: 'Total of the lines',
      cell: (row) => decimalOf(row.fileTotalMinor, row.currency),
    },
    estimate: { header: 'Our estimate', cell: (row) => decimalOf(row.estimateMinor, row.currency) },
    'unknown-estimates': {
      header: 'Deliveries without an estimate',
      cell: (row) => row.unknownEstimateCount,
    },
    lines: { header: 'Lines', cell: (row) => row.lineCount },
    'to-decide': { header: 'Lines to decide', cell: (row) => row.undecidedCount },
    added: { header: 'Added (UTC)', cell: (row) => row.createdAt.toString() },
  },
};

export const INVOICE_LINE_EXPORT_COLUMNS = [
  'charge',
  'charged',
  'gst',
  'courier-reference',
  'order-reference',
  'decision',
] as const;

const LINE_EXPORT: ExportSpec<CourierInvoiceLine, (typeof INVOICE_LINE_EXPORT_COLUMNS)[number]> = {
  name: 'courier-invoice-lines',
  sheetName: 'Invoice lines',
  fixed: [
    { header: 'Row in the file', cell: (row) => row.rowNumber },
    { header: 'Delivery', cell: (row) => row.sellerOrderReference ?? '' },
    { header: 'Result', cell: (row) => worded(row.result) },
    { header: 'Our estimate', cell: (row, currency) => decimalOf(row.estimateMinor, currency) },
    { header: 'Billed', cell: (row, currency) => decimalOf(row.billedMinor, currency) },
    {
      // Unknown stays empty: a delivery without an estimate differs by an amount nobody knows.
      header: 'Difference',
      cell: (row, currency) =>
        decimalOf(
          row.estimateMinor === null ? null : row.billedMinor - row.estimateMinor,
          currency,
        ),
    },
    { header: 'Currency', cell: (_row, currency) => currency },
  ],
  optional: {
    charge: { header: 'Type of charge', cell: (row) => worded(row.kind) },
    charged: { header: 'Date', cell: (row) => row.chargedOn ?? '' },
    gst: { header: 'GST', cell: (row, currency) => decimalOf(row.gstMinor, currency) },
    'courier-reference': {
      header: 'Courier reference',
      cell: (row) => row.courierReference ?? '',
    },
    'order-reference': {
      header: 'Order reference in the file',
      cell: (row) => row.orderReference ?? '',
    },
    decision: {
      header: 'Decision',
      cell: (row) => (row.decision === null ? '' : worded(row.decision)),
    },
  },
};

interface ExportRequest<K extends string, C extends string> {
  readonly format: 'csv' | 'xlsx';
  readonly columns: readonly C[];
  /** The chosen rows, or null for every row of the filter. */
  readonly ids: readonly Id<K>[] | null;
}

/** `format`, `columns` and `ids`; what is left is the list's own query. */
function parseExport<K extends string, C extends string>(
  query: InvoiceQuery,
  columns: readonly C[],
): Result<
  { readonly request: ExportRequest<K, C>; readonly rest: InvoiceQuery },
  ExportInputFailure | ExportTooLarge
> {
  if (typeof query !== 'object' || query === null || Array.isArray(query)) {
    return listQueryInvalid('query', 'type');
  }
  const { format: formatText, columns: columnText, ids: idText, ...rest } = query;
  const format = parseExportFormat(formatText);
  if (!format.ok) return format;
  const chosen = parseExportColumns(columnText, columns);
  if (!chosen.ok) return chosen;
  let ids: readonly Id<K>[] | null = null;
  if (!absent(idText)) {
    if (typeof idText !== 'string') return listQueryInvalid('ids', 'type');
    const parsed = parseExportIds(idText, INVOICE_EXPORT_MAX_IDS, (part) => {
      const id = parseId<K>(part.trim().toLowerCase());
      return id.ok ? id.value : null;
    });
    if (!parsed.ok) return parsed;
    ids = parsed.value;
  }
  return ok({ request: { format: format.value, columns: chosen.value, ids }, rest });
}

function fileOf<Row, C extends string>(
  deps: CourierInvoiceDependencies,
  market: MarketContext,
  spec: ExportSpec<Row, C>,
  request: ExportRequest<string, C>,
  rows: readonly Row[],
): ExportFile {
  const columns = [...spec.fixed, ...request.columns.map((key) => spec.optional[key])];
  const currency = deps.policy.currency(market);
  function* cells(): Generator<readonly (readonly ExportCell[])[]> {
    yield [columns.map(({ header }) => header)];
    for (let from = 0; from < rows.length; from += EXPORT_CHUNK) {
      const chunk = rows.slice(from, from + EXPORT_CHUNK);
      yield chunk.map((row) => columns.map(({ cell }) => cell(row, currency)));
    }
  }
  return buildExportFile({
    format: request.format,
    baseName: spec.name,
    sheetName: spec.sheetName,
    day: deps.clock.now().toZonedDateTimeISO(deps.policy.timeZone(market)).toPlainDate().toString(),
    groups: Readable.from(cells(), { objectMode: true }),
    sheetWriter: deps.sheetWriter,
  });
}

/** Orders rows by the ids they were asked with. */
function inOrder<Row extends { readonly id: string }>(
  ids: readonly string[],
  rows: readonly Row[],
): readonly Row[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/**
 * `shipping.export-courier-invoices`: the Invoices tab as a file: the chosen invoices, or every one
 * of the filter in the list's sort (at most 10,000). The rows are read once, so the file is one
 * moment of the list.
 */
export async function exportCourierInvoices(
  deps: CourierInvoiceDependencies,
  { market }: CallContext,
  query: InvoiceQuery,
): Promise<Result<ExportFile, InvoiceExportFailure>> {
  const asked = parseExport<'CourierInvoice', (typeof INVOICE_EXPORT_COLUMNS)[number]>(
    query,
    INVOICE_EXPORT_COLUMNS,
  );
  if (!asked.ok) return asked;
  const { request, rest } = asked.value;
  const parsed = parseQuery(
    rest,
    [...INVOICE_KEYS, 'sort', 'direction'],
    parseInvoiceFilter,
    SORTING.invoices,
  );
  if (!parsed.ok) return parsed;
  const { filter, list } = parsed.value;
  const { ids } = request;
  const picked = await deps.unitOfWork.run<
    { readonly rows: readonly CourierInvoice[]; readonly total: number },
    InvoiceListFailure
  >(
    market,
    async () => {
      if (ids !== null) {
        const rows = await deps.invoiceLists.invoicesByIds(market, ids);
        return rows.length === ids.length
          ? ok({ rows: inOrder(ids, rows), total: rows.length })
          : err(NOT_FOUND);
      }
      const total = await deps.invoiceLists.countInvoices(market, filter);
      const window = { offset: 0, limit: LIST_EXPORT_MAX_ROWS };
      const rows =
        total > LIST_EXPORT_MAX_ROWS
          ? []
          : await deps.invoiceLists.invoices(market, filter, list, window);
      return ok({ rows, total });
    },
    { readOnly: true },
  );
  if (!picked.ok) return picked;
  const { rows, total } = picked.value;
  const size = checkExportSize(total, total);
  if (!size.ok) return size;
  return ok(fileOf(deps, market, INVOICE_EXPORT, request, rows));
}

/**
 * `shipping.export-courier-invoice-lines`: the lines of one invoice as a file: the chosen ones, or
 * every line of the filter in the list's sort (an invoice holds at most 5,000).
 */
export async function exportCourierInvoiceLines(
  deps: CourierInvoiceDependencies,
  { market }: CallContext,
  { invoiceId, query }: { readonly invoiceId: unknown; readonly query: InvoiceQuery },
): Promise<Result<ExportFile, InvoiceExportFailure>> {
  const asked = parseExport<'CourierInvoiceLine', (typeof INVOICE_LINE_EXPORT_COLUMNS)[number]>(
    query,
    INVOICE_LINE_EXPORT_COLUMNS,
  );
  if (!asked.ok) return asked;
  const { request, rest } = asked.value;
  const parsed = parseQuery(
    rest,
    [...LINE_KEYS, 'sort', 'direction'],
    parseInvoiceLineFilter,
    SORTING.lines,
  );
  if (!parsed.ok) return parsed;
  const { filter, list } = parsed.value;
  const { ids } = request;
  const picked = await deps.unitOfWork.run<readonly CourierInvoiceLine[], InvoiceListFailure>(
    market,
    async () => {
      const invoice = await invoiceOf(deps, market, invoiceId);
      if (!invoice.ok) return invoice;
      const { id } = invoice.value;
      if (ids === null) {
        const window = { offset: 0, limit: COURIER_INVOICE_FILE_LIMITS.rows };
        return ok(await deps.invoiceLists.lines(market, id, filter, list, window));
      }
      const chosen = await deps.invoiceLists.linesByIds(market, id, ids);
      return chosen.length === ids.length ? ok(inOrder(ids, chosen)) : err(NOT_FOUND);
    },
    { readOnly: true },
  );
  if (!picked.ok) return picked;
  return ok(fileOf(deps, market, LINE_EXPORT, request, picked.value));
}
