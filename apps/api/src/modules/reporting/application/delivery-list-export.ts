import { err, minorUnitExponent, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Money, Result } from '@mondapac/shared-kernel';
import {
  buildExportFile,
  checkExportSize,
  parseExportColumns,
  parseExportFormat,
  parseExportIds,
  type ExportCell,
  type ExportFile,
  type ExportTooLarge,
  type SheetWriter,
} from '../../../platform/list-export';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import { DeliveriesExported } from '../domain/audit';
import type { DeliveryCursor } from '../domain/delivery-list';
import {
  deliveryRowsOf,
  readDeliveries,
  resolveDeliveries,
  type DeliveryListDependencies,
  type DeliveryListFailure,
  type DeliveryRow,
} from './delivery-list-flow';
import { DELIVERY_FILTER_KEYS, MAX_PAGE_SIZE, parseDeliverySelection } from './delivery-list-query';

/** Chosen rows one export may name; a larger choice is "every row of the filter" instead. */
export const DELIVERY_EXPORT_MAX_IDS = 200;
const OWN_KEYS: readonly string[] = ['format', 'columns', 'ids', 'zone'];

export interface DeliveryExportDependencies extends DeliveryListDependencies {
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly sheetWriter: SheetWriter;
}

export type DeliveryExportFailure = DeliveryListFailure | ExportTooLarge;

interface Column {
  readonly headers: readonly string[];
  readonly cells: (row: DeliveryRow, zone: string) => readonly ExportCell[];
}

/**
 * Minor units as a decimal amount of the currency. A loss is written as a number: the formula guard
 * would put a quote before the minus sign of a text, and a spreadsheet could not add it up.
 */
export function amountCell({ amount, currency }: Money): ExportCell {
  const exponent = minorUnitExponent(currency);
  const digits = (amount < 0n ? -amount : amount).toString().padStart(exponent + 1, '0');
  const whole = digits.slice(0, digits.length - exponent);
  const text = exponent === 0 ? whole : `${whole}.${digits.slice(-exponent)}`;
  if (amount >= 0n) return text;
  return amount >= BigInt(Number.MIN_SAFE_INTEGER) ? -Number(text) : `-${text}`;
}

const money = (label: string, of: (row: DeliveryRow) => Money | null | undefined): Column => ({
  headers: [label, `${label} currency`],
  cells: (row) => {
    const value = of(row);
    return value == null ? [null, null] : [amountCell(value), value.currency];
  },
});
const text = (label: string, of: (row: DeliveryRow) => string | null | undefined): Column => ({
  headers: [label],
  cells: (row) => [of(row) ?? null],
});
const yesNo = (value: boolean | null | undefined) => (value == null ? null : value ? 'yes' : 'no');

/** Always in the file, first. */
const FIXED: readonly Column[] = [
  text('Order ID', (row) => row.orderId),
  text('Stage', (row) => row.stage),
];

/** The columns to pick. A cost is empty without `shipping.carrier-delivery.view`, or when unknown. */
const COLUMNS = {
  reference: text('Order reference', (row) => row.reference),
  sellerOrderId: text('Seller order ID', (row) => row.sellerOrderId),
  store: {
    headers: ['Store', 'Seller ID'],
    cells: (row) => [row.storeName, row.sellerId],
  },
  customer: {
    headers: ['Customer name', 'Customer email'],
    cells: (row) => [row.customer?.displayName ?? null, row.customer?.email ?? null],
  },
  paid: {
    headers: ['Paid'],
    cells: (row, zone) => [
      row.paidAt
        .toZonedDateTimeISO(zone)
        .toString({ timeZoneName: 'never', smallestUnit: 'second' }),
    ],
  },
  delivery: text('Delivery method', (row) => row.deliveryMethod),
  state: text('State', (row) => row.state),
  fleet: text('Fleet quoted', (row) => row.fleet),
  courier: text('Courier', (row) => row.costs?.courier),
  deliveryPrice: money('Delivery price (incl. tax)', (row) => row.deliveryPrice),
  freeDelivery: money('Free delivery', (row) => row.freeDelivery),
  freeDeliveryReason: text('Free delivery reason', (row) => row.freeDeliveryReason),
  refunded: money('Delivery refunded', (row) => row.refunded),
  buyerPaid: money('Buyer paid (incl. tax)', (row) => row.buyerPaid),
  fleetPrice: money('Fleet price', (row) => row.costs?.fleetPrice),
  margin: money('Margin', (row) => row.costs?.margin),
  fallback: {
    headers: ['Fallback fleet', 'Fallback fleet price', 'Fallback fleet price currency'],
    cells: (row) => {
      const fallback = row.costs?.fallback ?? null;
      const price = fallback?.price ?? null;
      return [
        fallback?.fleet ?? null,
        ...(price === null ? [null, null] : [amountCell(price), price.currency]),
      ];
    },
  },
  absorbed: money('Absorbed by platform', (row) => row.costs?.fallback?.absorbed),
  fees: money('Fleet fees paid', (row) => row.costs?.fees),
  creditedByMistake: money(
    'Credited to the store by mistake',
    (row) => row.costs?.creditedByMistake,
  ),
  courierPrice: money('Courier price', (row) => row.costs?.courierPrice),
  priceSource: text('Courier price from', (row) => row.costs?.priceSource),
  otherInvoiceCharges: money('Other courier charges', (row) => row.costs?.otherInvoiceCharges),
  courierCost: money('Courier cost', (row) => row.costs?.courierCost),
  costStatus: text('Cost status', (row) => row.costs?.status),
  result: money('Result (buyer paid less courier cost)', (row) => row.costs?.result),
  overCap: text('Over cap', (row) => yesNo(row.costOverCap === true || row.costs?.wentOverCap)),
} satisfies Record<string, Column>;
type ColumnKey = keyof typeof COLUMNS;
export const DELIVERY_EXPORT_COLUMNS = Object.keys(COLUMNS) as readonly ColumnKey[];

const invalid = (path: string, code: string) =>
  err({ code: 'validation.failed', fields: [{ path, code }] } as const);

function zoneOf(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 64) return null;
  try {
    return Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(value).timeZoneId;
  } catch {
    return null;
  }
}

/** Writes the audit row in a unit of its own; false starts are answered, never sent as a file. */
async function recordExport(
  deps: DeliveryExportDependencies,
  context: CallContext,
  after: Parameters<typeof DeliveriesExported.entry>[1]['after'],
): Promise<Result<null, { readonly code: 'access.unavailable' }>> {
  return readDeliveries(
    deps,
    context,
    async () => {
      await deps.audit.record(context, DeliveriesExported.entry('deliveries', { after }));
      return null;
    },
    { readOnly: false },
  );
}

/**
 * The Deliveries list as a CSV or XLSX file, newest payment first: the chosen rows (`ids`) or every
 * row of the filter, at most 10,000. What the filter means is asked once, so the file is one list;
 * the rows then stream a page at a time. A name that cannot be read stops the file: an empty
 * customer would say that the admin may not see it. The download is audited before its first byte, and
 * a file whose audit row cannot be written is not sent.
 */
export async function exportDeliveries(
  deps: DeliveryExportDependencies,
  context: CallContext,
  input: Readonly<Record<string, unknown>>,
): Promise<Result<ExportFile, DeliveryExportFailure>> {
  const { market } = context;
  const known: readonly string[] = [...DELIVERY_FILTER_KEYS, ...OWN_KEYS];
  const unknown = Object.keys(input).find((key) => !known.includes(key));
  if (unknown !== undefined) return invalid(unknown.slice(0, 64), 'unknown-field');
  const format = parseExportFormat(input['format']);
  if (!format.ok) return format;
  const picked = parseExportColumns(input['columns'], DELIVERY_EXPORT_COLUMNS);
  if (!picked.ok) return picked;
  const columns: readonly Column[] = [
    ...FIXED,
    ...(input['columns'] === undefined ? DELIVERY_EXPORT_COLUMNS : picked.value).map(
      (key) => COLUMNS[key],
    ),
  ];
  let ids: readonly Id<'SellerOrder'>[] | null = null;
  if (input['ids'] !== undefined) {
    if (typeof input['ids'] !== 'string' || input['ids'] === '') return invalid('ids', 'type');
    const parsed = parseExportIds(input['ids'], DELIVERY_EXPORT_MAX_IDS, (part) => {
      const id = parseId<'SellerOrder'>(part.toLowerCase());
      return id.ok ? id.value : null;
    });
    if (!parsed.ok) return parsed;
    ids = parsed.value;
  }
  const zone = input['zone'] === undefined ? deps.zone.zoneOf(market) : zoneOf(input['zone']);
  if (zone === null) return invalid('zone', 'value');
  const selection = parseDeliverySelection(input);
  if (!selection.ok) return selection;

  const resolved = await resolveDeliveries(deps, context, selection.value, ids);
  if (!resolved.ok) return resolved;
  const { scope, costs, searchCapped } = resolved.value;
  // The file would miss rows and look whole.
  if (searchCapped) return invalid('search', 'too-broad');

  const page = async (after: DeliveryCursor | null) => {
    const read = await readDeliveries(deps, context, () =>
      deps.reader.newest(market, scope, after, MAX_PAGE_SIZE),
    );
    if (!read.ok) return read;
    const { rows, complete } = await deliveryRowsOf(deps, context, read.value, costs);
    if (!complete) return err({ code: 'access.unavailable' } as const);
    return ok({ rows, last: read.value.length < MAX_PAGE_SIZE ? null : read.value.at(-1)! });
  };
  const total = await readDeliveries(deps, context, () => deps.reader.count(market, scope));
  if (!total.ok) return total;
  const size = checkExportSize(total.value, total.value);
  if (!size.ok) return size;
  // Read before the answer starts, so that names nobody can read refuse the file instead of cutting it.
  const first = await page(null);
  if (!first.ok) return first;

  const keys: readonly string[] =
    input['columns'] === undefined ? DELIVERY_EXPORT_COLUMNS : picked.value;
  const audited = await recordExport(deps, context, {
    format: format.value,
    rowCount: total.value,
    selection: ids === null ? 'filter' : 'chosen-rows',
    customers: keys.includes('customer'),
    costs,
  });
  if (!audited.ok) return audited;

  const groups = (async function* () {
    yield [columns.flatMap((column) => column.headers)];
    let { rows, last } = first.value;
    for (;;) {
      yield rows.map((row) => columns.flatMap((column) => column.cells(row, zone)));
      if (last === null) return;
      const next = await page(last);
      if (!next.ok) throw new Error(`deliveries export: ${next.error.code}`);
      ({ rows, last } = next.value);
    }
  })();
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'delivery-costs',
      sheetName: 'Delivery costs',
      day: deps.clock.now().toZonedDateTimeISO(zone).toPlainDate().toString(),
      groups,
      sheetWriter: deps.sheetWriter,
    }),
  );
}
