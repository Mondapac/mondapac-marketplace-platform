import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Money, Result, Temporal } from '@mondapac/shared-kernel';
import type { PermissionProbe } from '../../../platform/list-query';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { DeliveryStage, FreeDeliveryReason } from '../domain/delivery-cost';
import {
  COST_SORT_KEYS,
  rowCostsOf,
  tabTotal,
  type DeliveryListFilter,
  type DeliveryRecord,
  type DeliveryRowCosts,
  type DeliveryTabCounts,
} from '../domain/delivery-list';
import type { DeliveryHistory } from '../domain/delivery-report';
import {
  encodeDeliveryCursor,
  parseDeliveryPaging,
  parseDeliverySelection,
  type DeliveryListInput,
  type DeliveryQueryRefused,
  type DeliverySelection,
} from './delivery-list-query';
import { historyOf } from './delivery-report-flow';
import type { DeliveryListReader, DeliveryListScope } from './ports/delivery-list-reader';
import type { DeliveryListLabels } from './ports/delivery-report-labels';
import type { DeliveryReportReader } from './ports/delivery-report-reader';
import type { MarketRegions, MarketZone } from './ports/market-zone';

const logger = new Logger('DeliveryList');

export interface DeliveryListDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly reader: DeliveryListReader;
  readonly report: Pick<DeliveryReportReader, 'backfill'>;
  readonly labels: DeliveryListLabels;
  readonly zone: MarketZone;
  readonly regions: MarketRegions;
  /** Answers whether the caller holds `shipping.carrier-delivery.view`. */
  readonly costsProbe: PermissionProbe;
}

export type DeliveryListFailure =
  | DeliveryQueryRefused
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  /** The owners of the names could not answer: an empty list would be wrong. */
  | { readonly code: 'reporting.search-unavailable' };

export interface DeliveryRow {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly orderId: Id<'Order'>;
  readonly sellerId: Id<'Seller'>;
  /** The next five are their owners' answers: null when there was none. */
  readonly reference: string | null;
  readonly accountId: Id<'Account'> | null;
  /** PERSONAL DATA; null without identity's customer key too. */
  readonly customer: { readonly displayName: string | null; readonly email: string } | null;
  readonly storeName: string | null;
  /** The booked courier passed the cost cap and the delivery is still open. */
  readonly costOverCap: boolean | null;
  readonly paidAt: Temporal.Instant;
  readonly deliveryMethod: string;
  readonly state: string | null;
  readonly stage: DeliveryStage;
  /** The fleet quoted at placement; null on an order older than quotes. */
  readonly fleet: string | null;
  readonly deliveryPrice: Money;
  readonly freeDelivery: Money;
  readonly freeDeliveryReason: FreeDeliveryReason | null;
  readonly refunded: Money;
  readonly buyerPaid: Money;
  /** Null without `shipping.carrier-delivery.view`. `wentOverCap` holds after the delivery closed. */
  readonly costs: (DeliveryRowCosts & { readonly wentOverCap: boolean | null }) | null;
}

export interface DeliveryListPage {
  readonly rows: readonly DeliveryRow[];
  readonly counts: DeliveryTabCounts;
  /** Page numbers: the total and the page. Previous/Next: both null. */
  readonly total: number | null;
  readonly page: number | null;
  readonly pageSize: number;
  readonly nextCursor: string | null;
  readonly searchCapped: boolean;
  readonly searchScope: 'customers-and-stores' | 'stores' | null;
  readonly costsAvailable: boolean;
  /** The states the filter `state` can name in this Market. */
  readonly states: readonly string[];
  /** Whether the older deliveries are all here, as in the report. */
  readonly history: DeliveryHistory;
}

/** A selection with every name and flag resolved by its owner: what the reader is asked. */
export interface ResolvedSelection {
  readonly scope: DeliveryListScope;
  readonly costs: boolean;
  readonly overCap: readonly Id<'SellerOrder'>[] | null;
  readonly searchCapped: boolean;
  readonly searchScope: DeliveryListPage['searchScope'];
}

const invalid = (path: string, code: string) =>
  err({ code: 'validation.failed', fields: [{ path, code }] } as const);

/** `unavailable`: whether the caller holds the key could not be told. */
async function costsAccess(
  deps: DeliveryListDependencies,
  context: CallContext,
): Promise<'granted' | 'denied' | 'unavailable'> {
  try {
    const answer = (await deps.costsProbe.execute(context, {})) as Result<
      unknown,
      { readonly code: string }
    >;
    if (answer.ok) return 'granted';
    return answer.error.code === 'access.denied' ? 'denied' : 'unavailable';
  } catch {
    return 'unavailable';
  }
}

/**
 * Asks the owners what the selection means, before any unit. A filter that would tell a cost by the
 * rows it leaves (the Loss tab, a cost status, the booked courier) is refused without shipping's key.
 */
export async function resolveDeliveries(
  deps: DeliveryListDependencies,
  context: CallContext,
  { filter, reference, search }: DeliverySelection,
  ids: readonly Id<'SellerOrder'>[] | null,
): Promise<Result<ResolvedSelection, DeliveryListFailure>> {
  const access = await costsAccess(deps, context);
  if (
    access !== 'granted' &&
    (filter.tab === 'loss' || filter.costStatus !== null || filter.courier !== null)
  ) {
    return err({ code: access === 'denied' ? 'access.denied' : 'access.unavailable' });
  }
  const [overCap, referenced, customers, stores] = await Promise.all([
    deps.labels.overCostCap(context),
    reference === null ? null : deps.labels.deliveriesOf(context, { reference }),
    search === null ? null : deps.labels.deliveriesOf(context, { customerName: search }),
    search === null ? null : deps.labels.storesMatching(context, search),
  ]);
  if (referenced === 'invalid') return invalid('q', 'format');
  if (customers === 'invalid') return invalid('search', 'length');
  if (
    referenced === 'unavailable' ||
    customers === 'unavailable' ||
    (search !== null && stores === null)
  ) {
    return err({ code: 'reporting.search-unavailable' });
  }
  const within: (readonly Id<'SellerOrder'>[])[] = ids === null ? [] : [ids];
  if (referenced !== null) within.push(referenced.sellerOrderIds);
  if (filter.tab === 'cost-over-cap') {
    if (overCap === null) return err({ code: 'access.unavailable' });
    within.push(overCap);
  }
  const parties: DeliveryListFilter['parties'] =
    customers === null || stores === null
      ? null
      : { sellerOrderIds: customers.sellerOrderIds, sellerIds: stores.sellerIds };
  return ok({
    scope: {
      currency: deps.zone.currencyOf(context.market),
      filter: { ...filter, within, parties },
    },
    costs: access === 'granted',
    overCap,
    searchCapped: customers !== null && stores !== null && (customers.capped || stores.capped),
    searchScope: customers === null ? null : customers.searched ? 'customers-and-stores' : 'stores',
  });
}

/** The rows with the names of their owners; `complete` as the labels port says it. */
export async function deliveryRowsOf(
  deps: DeliveryListDependencies,
  context: CallContext,
  records: readonly DeliveryRecord[],
  costs: boolean,
): Promise<{ readonly rows: readonly DeliveryRow[]; readonly complete: boolean }> {
  const [labels, stores] = await Promise.all([
    deps.labels.deliveryRows(
      context,
      records.map((record) => record.sellerOrderId),
    ),
    deps.labels.storeNames(context, [...new Set(records.map((record) => record.sellerId))]),
  ]);
  const rows = records.map((record): DeliveryRow => {
    const label = labels.rows.get(record.sellerOrderId) ?? null;
    const money = (amount: bigint): Money => ({ amount, currency: record.currency });
    return {
      sellerOrderId: record.sellerOrderId,
      orderId: record.orderId,
      sellerId: record.sellerId,
      reference: label?.reference ?? null,
      accountId: label?.accountId ?? null,
      customer: label?.customer ?? null,
      storeName: stores.get(record.sellerId) ?? null,
      costOverCap: label === null ? null : label.costOverCap === 'open',
      paidAt: record.paidAt,
      deliveryMethod: record.deliveryMethod,
      state: record.state,
      stage: record.stage,
      fleet: record.quotedFleet,
      deliveryPrice: money(record.price),
      freeDelivery: money(record.discount),
      freeDeliveryReason: record.freeDeliveryReason,
      refunded: money(record.refunded),
      buyerPaid: money(record.buyerPaid),
      costs: costs
        ? {
            ...rowCostsOf(record),
            wentOverCap: label === null ? null : label.costOverCap !== null,
          }
        : null,
    };
  });
  return { rows, complete: labels.complete };
}

/** Runs one read in a read-only unit (or the export's audit row in a writing one); a store failure is `access.unavailable`, logged by its class. */
export async function readDeliveries<T>(
  deps: DeliveryListDependencies,
  context: CallContext,
  read: () => Promise<T>,
  mode: { readonly readOnly: boolean } = { readOnly: true },
): Promise<Result<T, { readonly code: 'access.unavailable' }>> {
  try {
    const unit = await deps.unitOfWork.run<T, never>(
      context.market,
      async () => ok(await read()),
      mode,
    );
    return unit.ok ? unit : err({ code: 'access.unavailable' });
  } catch (error) {
    logger.warn({
      msg: 'reporting.deliveries.read-failed',
      thrown:
        error instanceof Error && /^[A-Za-z0-9_]{1,64}$/.test(error.constructor.name)
          ? error.constructor.name
          : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'access.unavailable' });
  }
}

/** True when the tab is the whole filter: its total is then the tab's own count. */
const onlyTab = ({ tab, within, ...rest }: DeliveryListFilter): boolean =>
  within.length === (tab === 'cost-over-cap' ? 1 : 0) &&
  Object.values(rest).every((value) => value === null);

/**
 * One page of the Deliveries list with the size of every tab. The figures come from reporting's own
 * table; a name that its owner does not answer is null and never fails the list.
 */
export async function listDeliveries(
  deps: DeliveryListDependencies,
  context: CallContext,
  input: DeliveryListInput,
): Promise<Result<DeliveryListPage, DeliveryListFailure>> {
  const { market } = context;
  const zone = deps.zone.zoneOf(market);
  const selection = parseDeliverySelection(input);
  const paging = parseDeliveryPaging(input, zone);
  if (!selection.ok || !paging.ok) {
    return err({
      code: 'validation.failed',
      fields: [
        ...(selection.ok ? [] : selection.error.fields),
        ...(paging.ok ? [] : paging.error.fields),
      ],
    });
  }
  const resolved = await resolveDeliveries(deps, context, selection.value, null);
  if (!resolved.ok) return resolved;
  const { scope, costs, overCap, searchCapped, searchScope } = resolved.value;
  const at = paging.value;
  const read = await readDeliveries(deps, context, async () => {
    const [found, counted, backfill] = await Promise.all([
      at.kind === 'prev-next'
        ? // One row more than asked tells whether a next page exists.
          deps.reader.newest(market, scope, at.after, at.limit + 1)
        : deps.reader.page(
            market,
            scope,
            // Without shipping's key a rank by cost would tell it: newest payment first instead.
            costs || !COST_SORT_KEYS.includes(at.sort.key)
              ? at.sort
              : { key: 'paid', direction: 'desc' },
            { offset: (at.page - 1) * at.pageSize, limit: at.pageSize },
          ),
      deps.reader.tabCounts(market, scope.currency, overCap),
      deps.report.backfill(market),
    ]);
    const counts: DeliveryTabCounts = { ...counted, loss: costs ? counted.loss : null };
    const total =
      at.kind === 'prev-next'
        ? null
        : ((onlyTab(scope.filter) ? tabTotal(counts, scope.filter.tab) : null) ??
          (await deps.reader.count(market, scope)));
    return { found, counts, total, backfill };
  });
  if (!read.ok) return read;
  const { found, counts, total, backfill } = read.value;
  const records = at.kind === 'prev-next' ? found.slice(0, at.limit) : found;
  const last = records.at(-1);
  const { rows } = await deliveryRowsOf(deps, context, records, costs);
  return ok({
    rows,
    counts,
    total,
    page: at.kind === 'pages' ? at.page : null,
    pageSize: at.kind === 'pages' ? at.pageSize : at.limit,
    nextCursor:
      last !== undefined && found.length > records.length ? encodeDeliveryCursor(last) : null,
    searchCapped,
    searchScope,
    costsAvailable: costs,
    states: deps.regions.regionsOf(market),
    history: historyOf(backfill, zone),
  });
}
