import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { StepUpProofConsumer } from '../../../platform/authz';
import {
  buildExportFile,
  checkExportSize,
  LIST_EXPORT_MAX_ROWS,
  parseExportColumns,
  parseExportFormat,
  parseExportIds,
  type ExportCell,
  type ExportFile,
  type SheetWriter,
} from '../../../platform/list-export';
import { heldKeys, MAX_PAGED_ROWS, type PermissionProbe } from '../../../platform/list-query';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { COMMISSION_PAYOUTS_MONEY_CHECK_CLOSE } from '../contracts/permissions';
import {
  amountAtStake,
  MONEY_DIFFERENCE_EXPORT_COLUMNS,
  MONEY_DIFFERENCE_SORT_KEYS,
  MONEY_DIFFERENCE_VIEWS,
  statusOf,
  type ListedDifference,
  type MoneyDifferenceCursor,
  type MoneyDifferenceExportColumn,
  type MoneyDifferenceFilter,
  type MoneyDifferenceRowAction,
  type MoneyDifferenceSort,
  type MoneyDifferenceStatus,
  type MoneyDifferenceView,
} from '../domain/admin-money-check-list';
import { MoneyDifferenceClosed } from '../domain/audit';
import {
  CLOSE_REASONS,
  coverageKey,
  DAYS_BACK,
  isBookCheck,
  lostDays,
  MONEY_CHECKS,
  nightOf,
  type Coverage,
  type MoneyCheckName,
  type MoneyCloseReason,
  type NotRunReason,
} from '../domain/money-check';
import { decimalOf } from './admin-payout-list-flow';
import type { AdminMoneyCheckReader, RunGroup } from './ports/admin-money-check.reader';
import type { AdminNames } from './ports/admin-names';
import type { PayoutHoldRecord, PayoutHoldRepository } from './ports/payout-hold.repository';
import type { PayoutPolicy } from './ports/payout-gateways';
import type { SellerNames } from './ports/seller-names';
import type { StoreNameSearch } from './ports/store-name-search';
import { spendStepUp, type StepUpFailure } from './step-up';

// The admin page Money checks (accounting 1.4; docs/design/domain/commission-payouts.md 4.9b): what
// each check said last, the differences as a super list, one difference with the payout holds it
// placed, and closing one with a reason. Closing corrects no book and releases no hold.

const logger = new Logger('AdminMoneyChecks');

export interface AdminMoneyCheckDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly list: AdminMoneyCheckReader;
  readonly holds: Pick<PayoutHoldRepository, 'listBySource'>;
  readonly payoutPolicy: Pick<PayoutPolicy, 'marketTimeZone'>;
  readonly sellerNames: SellerNames;
  readonly storeSearch: StoreNameSearch;
  readonly adminNames: AdminNames;
  readonly stepUp: StepUpProofConsumer;
  readonly audit: AuditWriter;
  /** Whether the caller may close, so that a row's menu says so. */
  readonly probes: Readonly<
    Record<typeof COMMISSION_PAYOUTS_MONEY_CHECK_CLOSE.key, PermissionProbe>
  >;
  readonly sheetWriter: SheetWriter;
  readonly clock: Clock;
}

type Field = { readonly path: string; readonly code: string };

export type MoneyCheckPageFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly Field[] }
  | { readonly code: 'commission-payouts.money-difference-not-found' }
  | { readonly code: 'commission-payouts.search-unavailable' };

const adminOf = (context: CallContext) =>
  context.actor.kind === 'authenticated' && context.actor.population === 'admin'
    ? context.actor
    : null;

// --- the checks --------------------------------------------------------------------------------

/** How long a night has to give its first answer before the page says that a check did not run. */
export const RUN_WAIT = Temporal.Duration.from({ hours: 2 });
/** Open differences whose amounts are added up; with more the page shows the number only. */
export const SUMMED_AT_MOST = 1000;

/**
 * `ran`: last night's check has an answer. `days-missing`: it has, but older days have none.
 * `not-run`: last night has none, whatever an earlier night said.
 */
export type MoneyCheckRunState = 'ran' | 'days-missing' | 'not-run';

export interface MoneyCheckView {
  readonly check: MoneyCheckName;
  readonly state: MoneyCheckRunState;
  /** Why it has no answer; `not-started` when nothing tried. Null when it ran. */
  readonly reason: NotRunReason | 'not-started' | null;
  /** When it last had an answer. */
  readonly lastRunAt: Temporal.Instant | null;
  /** Days nobody compared with Stripe: those of the last month, and {@link daysLost}. */
  readonly daysMissing: number;
  /** Of them, the days too old to be asked for again: only a person can still compare them. */
  readonly daysLost: number;
  /** The answer that counts for some day named more differences than are stored. */
  readonly truncated: boolean;
  readonly openCount: number;
  /** The money the open ones are about, one sum per currency; null when there are too many. */
  readonly openAmounts:
    readonly { readonly amountMinor: bigint; readonly currency: string }[] | null;
}

const latest = (groups: readonly RunGroup[]): RunGroup | null =>
  groups.reduce<RunGroup | null>(
    (found, group) =>
      found === null || Temporal.Instant.compare(group.finishedAt, found.finishedAt) > 0
        ? group
        : found,
    null,
  );

/**
 * Whether an answer that counts today named more differences than are stored: for a book the last
 * one, for a check with Stripe the last one of any day. A later answer for an older day says nothing
 * about a newer day, and nobody asks for a day of long ago again.
 */
function isTruncated(answers: readonly RunGroup[], check: MoneyCheckName): boolean {
  if (isBookCheck(check)) return latest(answers)?.truncated ?? false;
  const lastOfDay = new Map<string, RunGroup>();
  for (const run of answers) {
    const day = run.day.toString();
    const last = lastOfDay.get(day);
    lastOfDay.set(day, last === undefined ? run : latest([last, run])!);
  }
  return [...lastOfDay.values()].some(({ truncated }) => truncated);
}

function sumsOf(differences: readonly ListedDifference[]) {
  const sums = new Map<string, bigint>();
  for (const { ours, stripe } of differences) {
    const amount = amountAtStake(ours, stripe);
    if (amount === null) continue;
    sums.set(amount.currency, (sums.get(amount.currency) ?? 0n) + amount.amountMinor);
  }
  return [...sums]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([currency, amountMinor]) => ({ currency, amountMinor }));
}

/** What each check said last. "Not run" is never told as "agrees". */
export async function viewMoneyChecks(
  deps: AdminMoneyCheckDependencies,
  context: CallContext,
): Promise<Result<readonly MoneyCheckView[], MoneyCheckPageFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  const zone = deps.payoutPolicy.marketTimeZone(market);
  const night = nightOf(deps.clock.now().subtract(RUN_WAIT), zone);
  const read = await deps.unitOfWork.run<
    {
      readonly runs: readonly RunGroup[];
      readonly counts: ReadonlyMap<MoneyCheckName, number>;
      readonly open: readonly ListedDifference[];
    },
    never
  >(
    market,
    async () =>
      ok({
        runs: await deps.list.runs(market),
        counts: await deps.list.countOpenByCheck(market),
        open: await deps.list.open(market, SUMMED_AT_MOST + 1),
      }),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { runs, counts, open } = read.value;
  const coverage: Coverage = new Map(
    runs
      .filter(({ notRun }) => notRun === null)
      .map((run) => [coverageKey(run.check, run.day), run.startedAt]),
  );
  return ok(
    MONEY_CHECKS.map((check): MoneyCheckView => {
      const own = runs.filter((run) => run.check === check);
      const answers = own.filter(({ notRun }) => notRun === null);
      const answered = latest(answers);
      const ranTonight = own.some(
        (run) =>
          run.notRun === null &&
          Temporal.PlainDate.compare(run.day, night.newestDay) >= 0 &&
          Temporal.Instant.compare(run.startedAt, night.begins) >= 0,
      );
      let daysMissing = 0;
      let daysLost = 0;
      if (!isBookCheck(check)) {
        // Its own first day: a check that is newer than the others has not missed what was before it.
        const firstDay = own.reduce<Temporal.PlainDate | null>(
          (first, { day }) =>
            first === null || Temporal.PlainDate.compare(day, first) < 0 ? day : first,
          null,
        );
        if (firstDay !== null) daysLost = lostDays(check, night, firstDay, coverage);
        daysMissing = daysLost;
        for (let back = 0; back < DAYS_BACK; back += 1) {
          const day = night.newestDay.subtract({ days: back });
          if (!coverage.has(coverageKey(check, day))) daysMissing += 1;
        }
      }
      const tried = latest(own);
      const failedLast = tried !== null && tried.notRun !== null ? tried.notRun : 'not-started';
      return {
        check,
        state: !ranTonight ? 'not-run' : daysMissing > 0 ? 'days-missing' : 'ran',
        reason: ranTonight ? null : failedLast,
        lastRunAt: answered?.finishedAt ?? null,
        daysMissing,
        daysLost,
        truncated: isTruncated(answers, check),
        openCount: counts.get(check) ?? 0,
        openAmounts:
          open.length > SUMMED_AT_MOST ? null : sumsOf(open.filter((row) => row.check === check)),
      };
    }),
  );
}

// --- the list ----------------------------------------------------------------------------------

export const MONEY_DIFFERENCE_DEFAULT_PAGE_SIZE = 25;
export const MONEY_DIFFERENCE_MAX_PAGE_SIZE = 100;
export const MONEY_DIFFERENCE_EXPORT_MAX_IDS = 200;
const SEARCH_MIN = 2;
const SEARCH_MAX = 80;
const EXPORT_CHUNK = 500;
/** What a stored reference may look like (CHECK). */
const REFERENCE = /^[A-Za-z0-9:_-]{1,204}$/;

export interface MoneyDifferenceListInput {
  /** `open` (default), `closed`, `cleared` or `all`. */
  readonly view?: unknown;
  readonly check?: unknown;
  /** An id: of the difference, of what it is about, or of Stripe's object; exact. */
  readonly q?: unknown;
  /** A part of the store name, 2 to 80 characters. */
  readonly search?: unknown;
  readonly sellerId?: unknown;
  /** ISO instants on when it was found: at or after `from`, before `to`. */
  readonly from?: unknown;
  readonly to?: unknown;
  readonly sort?: unknown;
  readonly direction?: unknown;
  readonly page?: unknown;
  readonly pageSize?: unknown;
  /** Previous/Next: asked for by `cursor` or `limit`, newest found first only. */
  readonly cursor?: unknown;
  readonly limit?: unknown;
}

export interface MoneyDifferenceRow extends ListedDifference {
  readonly status: MoneyDifferenceStatus;
  readonly amount: { readonly amountMinor: bigint; readonly currency: string } | null;
  readonly seller: { readonly sellerId: Id<'Seller'>; readonly storeName: string | null } | null;
  readonly actions: readonly MoneyDifferenceRowAction[];
}

export interface MoneyDifferencePage {
  readonly differences: readonly MoneyDifferenceRow[];
  readonly counts: Readonly<Record<MoneyDifferenceView, number>>;
  readonly total: number | null;
  readonly page: number | null;
  readonly pageSize: number;
  readonly nextCursor: string | null;
  readonly searchCapped: boolean;
}

type Paging =
  | { readonly kind: 'pages'; readonly page: number; readonly pageSize: number }
  | {
      readonly kind: 'prev-next';
      readonly after: MoneyDifferenceCursor | null;
      readonly limit: number;
    };

interface Selector {
  readonly filter: MoneyDifferenceFilter;
  readonly sellerId: Id<'Seller'> | null;
  readonly search: string | null;
}

const encodeCursor = (row: ListedDifference): string =>
  `${row.foundAt.epochMilliseconds}.${row.id}`;

function decodeCursor(value: unknown): MoneyDifferenceCursor | null {
  const match = typeof value === 'string' ? /^([0-9]{1,15})\.([0-9a-f-]{36})$/.exec(value) : null;
  const id = match === null ? null : parseId<'MoneyDifference'>(match[2]!);
  if (match === null || id === null || !id.ok) return null;
  return { foundAt: Temporal.Instant.fromEpochMilliseconds(Number(match[1])), id: id.value };
}

const given = (value: unknown) => value !== undefined && value !== '';

function parseSelector(input: MoneyDifferenceListInput, fields: Field[]): Selector {
  const oneOf = <T extends string>(path: string, value: unknown, list: readonly T[]): T | null => {
    if (!given(value)) return null;
    if (list.includes(value as T)) return value as T;
    fields.push({ path, code: 'value' });
    return null;
  };
  const instant = (path: 'from' | 'to', value: unknown): Temporal.Instant | null => {
    if (!given(value)) return null;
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
  const view = oneOf('view', input.view, MONEY_DIFFERENCE_VIEWS) ?? 'open';
  const check = oneOf('check', input.check, MONEY_CHECKS);
  let reference: string | null = null;
  if (given(input.q)) {
    const typed = typeof input.q === 'string' ? input.q.trim() : '';
    if (REFERENCE.test(typed)) reference = typed;
    else fields.push({ path: 'q', code: 'format' });
  }
  let search: string | null = null;
  if (given(input.search)) {
    const text = typeof input.search === 'string' ? input.search.trim() : '';
    const length = [...text].length;
    if (length >= SEARCH_MIN && length <= SEARCH_MAX) search = text;
    else fields.push({ path: 'search', code: 'length' });
  }
  let sellerId: Id<'Seller'> | null = null;
  if (given(input.sellerId)) {
    const parsed = typeof input.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
    if (parsed?.ok === true) sellerId = parsed.value;
    else fields.push({ path: 'sellerId', code: 'format' });
  }
  const from = instant('from', input.from);
  const to = instant('to', input.to);
  if (from !== null && to !== null && Temporal.Instant.compare(from, to) >= 0) {
    fields.push({ path: 'to', code: 'range' });
  }
  return {
    filter: { status: view === 'all' ? null : view, check, reference, from, to, sellerIds: null },
    sellerId,
    search,
  };
}

function parseSort(input: MoneyDifferenceListInput, fields: Field[]): MoneyDifferenceSort {
  const key = input.sort ?? 'found';
  const direction = input.direction ?? 'desc';
  if (!(MONEY_DIFFERENCE_SORT_KEYS as readonly unknown[]).includes(key)) {
    fields.push({ path: 'sort', code: 'value' });
  }
  if (direction !== 'asc' && direction !== 'desc') {
    fields.push({ path: 'direction', code: 'value' });
  }
  return { key: key as MoneyDifferenceSort['key'], direction: direction as 'asc' | 'desc' };
}

function parsePaging(input: MoneyDifferenceListInput, fields: Field[]): Paging {
  const whole = (path: string, value: unknown, max: number, fallback: number): number => {
    if (value === undefined) return fallback;
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= max) {
      return value;
    }
    fields.push({ path, code: 'range' });
    return fallback;
  };
  if (input.cursor !== undefined || input.limit !== undefined) {
    for (const path of ['page', 'pageSize', 'sort', 'direction'] as const) {
      if (input[path] !== undefined) fields.push({ path, code: 'with-cursor' });
    }
    const after = input.cursor === undefined ? null : decodeCursor(input.cursor);
    if (input.cursor !== undefined && after === null) {
      fields.push({ path: 'cursor', code: 'format' });
    }
    return {
      kind: 'prev-next',
      after,
      limit: whole(
        'limit',
        input.limit,
        MONEY_DIFFERENCE_MAX_PAGE_SIZE,
        MONEY_DIFFERENCE_DEFAULT_PAGE_SIZE,
      ),
    };
  }
  const page = whole('page', input.page, MAX_PAGED_ROWS, 1);
  const pageSize = whole(
    'pageSize',
    input.pageSize,
    MONEY_DIFFERENCE_MAX_PAGE_SIZE,
    MONEY_DIFFERENCE_DEFAULT_PAGE_SIZE,
  );
  if (page * pageSize > MAX_PAGED_ROWS) fields.push({ path: 'page', code: 'too-deep' });
  return { kind: 'pages', page, pageSize };
}

/** The filter with its sellers. A store search that fails refuses the request; it is never logged. */
async function withSellers(
  deps: AdminMoneyCheckDependencies,
  context: CallContext,
  { filter, sellerId, search }: Selector,
): Promise<
  Result<
    { readonly filter: MoneyDifferenceFilter; readonly capped: boolean },
    MoneyCheckPageFailure
  >
> {
  const only = sellerId === null ? null : [sellerId];
  if (search === null) return ok({ filter: { ...filter, sellerIds: only }, capped: false });
  try {
    const { sellerIds, capped } = await deps.storeSearch.storesMatching(context, search);
    return ok({
      filter: {
        ...filter,
        sellerIds: only === null ? sellerIds : sellerIds.filter((id) => id === sellerId),
      },
      capped,
    });
  } catch {
    logger.warn({
      msg: 'commission-payouts.money-difference-search.lookup-failed',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'commission-payouts.search-unavailable' });
  }
}

/** A name that cannot be read degrades to the id. */
async function storeNamesOf(
  deps: AdminMoneyCheckDependencies,
  context: CallContext,
  sellerIds: readonly Id<'Seller'>[],
): Promise<ReadonlyMap<Id<'Seller'>, string | null>> {
  const names = new Map<Id<'Seller'>, string | null>();
  const ids = [...new Set(sellerIds)];
  for (let start = 0; start < ids.length; start += 100) {
    try {
      const read = await deps.sellerNames.storeNames(context, ids.slice(start, start + 100));
      if (read !== 'unavailable') for (const [id, name] of read) names.set(id, name);
    } catch {
      // Without a name the page shows the id.
    }
  }
  return names;
}

const rowOf = (
  difference: ListedDifference,
  names: ReadonlyMap<Id<'Seller'>, string | null>,
  mayClose: boolean,
): MoneyDifferenceRow => {
  const status = statusOf(difference);
  const [sellerId] = difference.sellerIds;
  return {
    ...difference,
    status,
    amount: amountAtStake(difference.ours, difference.stripe),
    seller: sellerId === undefined ? null : { sellerId, storeName: names.get(sellerId) ?? null },
    actions: mayClose && status === 'open' ? ['open', 'close'] : ['open'],
  };
};

const mayCloseOf = async (deps: AdminMoneyCheckDependencies, context: CallContext) =>
  (await heldKeys(context, deps.probes)).has(COMMISSION_PAYOUTS_MONEY_CHECK_CLOSE.key);

/** One page of the Market's differences, with the count of every view whatever the filter. */
export async function listMoneyDifferences(
  deps: AdminMoneyCheckDependencies,
  context: CallContext,
  input: MoneyDifferenceListInput,
): Promise<Result<MoneyDifferencePage, MoneyCheckPageFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const fields: Field[] = [];
  const selector = parseSelector(input ?? {}, fields);
  const paging = parsePaging(input ?? {}, fields);
  const sort: MoneyDifferenceSort =
    paging.kind === 'pages' ? parseSort(input ?? {}, fields) : { key: 'found', direction: 'desc' };
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  const resolved = await withSellers(deps, context, selector);
  if (!resolved.ok) return resolved;
  const { filter, capped } = resolved.value;
  const { market } = context;

  const read = await deps.unitOfWork.run<
    {
      readonly rows: readonly ListedDifference[];
      readonly total: number | null;
      readonly nextCursor: string | null;
      readonly counts: Readonly<Record<MoneyDifferenceStatus, number>>;
    },
    never
  >(
    market,
    async () => {
      const counts = await deps.list.countByStatus(market);
      if (paging.kind === 'pages') {
        const { page, pageSize } = paging;
        const rows = await deps.list.page(market, filter, sort, (page - 1) * pageSize, pageSize);
        return ok({
          rows,
          total: await deps.list.count(market, filter),
          nextCursor: null,
          counts,
        });
      }
      // One row more than asked tells whether a next page exists.
      const { limit, after } = paging;
      const more = await deps.list.page(market, filter, sort, 0, limit + 1, after);
      const rows = more.slice(0, limit);
      const last = rows.at(-1);
      const nextCursor = more.length > limit && last !== undefined ? encodeCursor(last) : null;
      return ok({ rows, total: null, nextCursor, counts });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { rows, total, nextCursor, counts } = read.value;
  const [names, mayClose] = await Promise.all([
    storeNamesOf(
      deps,
      context,
      rows.flatMap(({ sellerIds }) => sellerIds),
    ),
    mayCloseOf(deps, context),
  ]);
  return ok({
    differences: rows.map((row) => rowOf(row, names, mayClose)),
    counts: { ...counts, all: counts.open + counts.closed + counts.cleared },
    total,
    page: paging.kind === 'pages' ? paging.page : null,
    pageSize: paging.kind === 'pages' ? paging.pageSize : paging.limit,
    nextCursor,
    searchCapped: capped,
  });
}

// --- one difference ----------------------------------------------------------------------------

export interface MoneyDifferenceDetail extends MoneyDifferenceRow {
  readonly closedByName: string | null;
  /** The payout holds it placed: one for each seller, also a second one the row does not name. */
  readonly holds: readonly {
    readonly holdId: Id<'PayoutHold'>;
    readonly sellerId: Id<'Seller'>;
    readonly storeName: string | null;
    readonly releasedAt: Temporal.Instant | null;
  }[];
}

const idOf = (value: unknown): Id<'MoneyDifference'> | null => {
  const parsed = typeof value === 'string' ? parseId<'MoneyDifference'>(value) : null;
  return parsed?.ok === true ? parsed.value : null;
};

const badId = {
  code: 'validation.failed' as const,
  fields: [{ path: 'differenceId', code: 'format' }],
};

export async function viewMoneyDifference(
  deps: AdminMoneyCheckDependencies,
  context: CallContext,
  input: { readonly differenceId: unknown },
): Promise<Result<MoneyDifferenceDetail, MoneyCheckPageFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const id = idOf(input?.differenceId);
  if (id === null) return err(badId);
  const { market } = context;
  const read = await deps.unitOfWork.run<
    { readonly found: ListedDifference; readonly holds: readonly PayoutHoldRecord[] },
    MoneyCheckPageFailure
  >(
    market,
    async () => {
      const [found] = await deps.list.byIds(market, [id]);
      if (found === undefined) {
        return err({ code: 'commission-payouts.money-difference-not-found' });
      }
      return ok({ found, holds: await deps.holds.listBySource(market, 'admin-review', id) });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { found, holds } = read.value;
  const [names, admins, mayClose] = await Promise.all([
    storeNamesOf(deps, context, [...found.sellerIds, ...holds.map(({ sellerId }) => sellerId)]),
    found.closedBy === null
      ? Promise.resolve(new Map<string, string>())
      : deps.adminNames.namesOf(context, [found.closedBy]),
    mayCloseOf(deps, context),
  ]);
  return ok({
    ...rowOf(found, names, mayClose),
    closedByName: found.closedBy === null ? null : (admins.get(found.closedBy) ?? null),
    holds: holds.map((hold) => ({
      holdId: hold.id,
      sellerId: hold.sellerId,
      storeName: names.get(hold.sellerId) ?? null,
      releasedAt: hold.releasedAt,
    })),
  });
}

// --- closing -----------------------------------------------------------------------------------

export type CloseMoneyDifferenceFailure =
  | MoneyCheckPageFailure
  | { readonly code: 'commission-payouts.money-difference.not-open' }
  | StepUpFailure;

export interface MoneyDifferenceClosedView {
  readonly differenceId: Id<'MoneyDifference'>;
  readonly reason: MoneyCloseReason;
  readonly closedAt: Temporal.Instant;
}

/**
 * Closes an open difference with a reason. The same two figures are then never told again, so it asks
 * for a two-step code. No book changes, and a payout hold it placed stays until it is released.
 */
export async function closeMoneyDifference(
  deps: AdminMoneyCheckDependencies,
  context: CallContext,
  input: { readonly differenceId: unknown; readonly reason: unknown },
): Promise<Result<MoneyDifferenceClosedView, CloseMoneyDifferenceFailure>> {
  const actor = adminOf(context);
  if (actor === null) return err({ code: 'access.denied' });
  const id = idOf(input?.differenceId);
  if (id === null) return err(badId);
  const reason = input.reason as MoneyCloseReason;
  if (!CLOSE_REASONS.includes(reason)) {
    return err({ code: 'validation.failed', fields: [{ path: 'reason', code: 'value' }] });
  }
  const { market } = context;
  const at = deps.clock.now();
  return deps.unitOfWork.run<MoneyDifferenceClosedView, CloseMoneyDifferenceFailure>(
    market,
    async () => {
      const [found] = await deps.list.byIds(market, [id]);
      if (found === undefined) {
        return err({ code: 'commission-payouts.money-difference-not-found' });
      }
      if (statusOf(found) !== 'open') {
        return err({ code: 'commission-payouts.money-difference.not-open' });
      }
      const spent = await spendStepUp(deps, context, COMMISSION_PAYOUTS_MONEY_CHECK_CLOSE.key, id);
      if (!spent.ok) return spent;
      const closed = await deps.list.close(market, id, { at, by: actor.accountId, reason });
      if (!closed) return err({ code: 'commission-payouts.money-difference.not-open' });
      await deps.audit.record(
        context,
        MoneyDifferenceClosed.entry(id, {
          after: {
            check: found.check,
            kind: found.kind,
            sellerId: found.sellerIds[0] ?? null,
            reason,
          },
        }),
      );
      return ok({ differenceId: id, reason, closedAt: at });
    },
  );
}

// --- the export --------------------------------------------------------------------------------

export interface MoneyDifferenceExportInput extends MoneyDifferenceListInput {
  readonly format?: unknown;
  readonly columns?: unknown;
  readonly ids?: unknown;
}

export type MoneyDifferenceExportFailure =
  | MoneyCheckPageFailure
  | { readonly code: 'batch.too-large'; readonly max: number; readonly total?: number };

const EXPORT_KEYS = new Set([
  'format',
  'columns',
  'ids',
  'view',
  'check',
  'q',
  'search',
  'sellerId',
  'from',
  'to',
  'sort',
  'direction',
]);

const HEADERS = {
  base: [
    'Difference ID',
    'Check',
    'What differs',
    'About',
    'Reference',
    'First record',
    'First state',
    'Second record',
    'Second state',
    'Difference',
    'Currency',
    'Status',
    'Found (UTC)',
  ],
  seller: ['Seller', 'Seller ID'],
  'stripe-object': ['Stripe object'],
  'last-found': ['Last seen (UTC)'],
  'close-reason': ['Closed because'],
} as const satisfies Record<MoneyDifferenceExportColumn | 'base', readonly string[]>;

/** Up to 10,000 differences: the chosen `ids` (at most 200) or what the list's query matches. */
export async function exportMoneyDifferences(
  deps: AdminMoneyCheckDependencies,
  context: CallContext,
  input: MoneyDifferenceExportInput,
): Promise<Result<ExportFile, MoneyDifferenceExportFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const unknown = Object.keys(input ?? {}).find((key) => !EXPORT_KEYS.has(key));
  if (unknown !== undefined) {
    return err({ code: 'validation.failed', fields: [{ path: unknown, code: 'unknown' }] });
  }
  const format = parseExportFormat(input.format);
  if (!format.ok) return format;
  const columns = parseExportColumns(input.columns, MONEY_DIFFERENCE_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const { market } = context;

  let ids: readonly Id<'MoneyDifference'>[];
  if (given(input.ids)) {
    if (typeof input.ids !== 'string') {
      return err({ code: 'validation.failed', fields: [{ path: 'ids', code: 'type' }] });
    }
    const listed = parseExportIds(input.ids, MONEY_DIFFERENCE_EXPORT_MAX_IDS, (part) =>
      idOf(part.trim().toLowerCase()),
    );
    if (!listed.ok) return listed;
    ids = listed.value;
    const wanted = ids;
    const found = await deps.unitOfWork.run<number, never>(
      market,
      async () => ok((await deps.list.byIds(market, wanted)).length),
      { readOnly: true },
    );
    if (!found.ok) return found;
    if (found.value !== new Set(wanted).size) {
      return err({ code: 'commission-payouts.money-difference-not-found' });
    }
  } else {
    const fields: Field[] = [];
    const selector = parseSelector(input, fields);
    const sort = parseSort(input, fields);
    if (fields.length > 0) return err({ code: 'validation.failed', fields });
    const resolved = await withSellers(deps, context, selector);
    if (!resolved.ok) return resolved;
    // A search that matched more stores than it can carry would export only part of the list.
    if (resolved.value.capped) {
      return err({ code: 'validation.failed', fields: [{ path: 'search', code: 'too-broad' }] });
    }
    const { filter } = resolved.value;
    const picked = await deps.unitOfWork.run<
      { readonly found: readonly Id<'MoneyDifference'>[]; readonly total: number },
      never
    >(
      market,
      async () => {
        const found = await deps.list.idsPage(market, filter, sort, LIST_EXPORT_MAX_ROWS + 1);
        const all = found.length <= LIST_EXPORT_MAX_ROWS;
        return ok({ found, total: all ? found.length : await deps.list.count(market, filter) });
      },
      { readOnly: true },
    );
    if (!picked.ok) return picked;
    const size = checkExportSize(picked.value.found.length, picked.value.total);
    if (!size.ok) return size;
    ids = picked.value.found;
  }
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'money-differences',
      sheetName: 'Money differences',
      day: deps.clock.now().toString().slice(0, 10),
      groups: exportRows(deps, context, ids, columns.value),
      sheetWriter: deps.sheetWriter,
    }),
  );
}

const decimal = (side: { readonly amountMinor: bigint; readonly currency: string } | null) =>
  side === null ? '' : decimalOf(side.amountMinor, side.currency);

function cellsOf(
  column: MoneyDifferenceExportColumn,
  row: ListedDifference,
  names: ReadonlyMap<Id<'Seller'>, string | null>,
): readonly ExportCell[] {
  const [sellerId] = row.sellerIds;
  switch (column) {
    case 'seller':
      return sellerId === undefined ? ['', ''] : [names.get(sellerId) ?? '', sellerId];
    case 'stripe-object':
      return [row.providerRef ?? ''];
    case 'last-found':
      return [row.lastFoundAt.toString()];
    case 'close-reason':
      return [row.closeReason ?? ''];
  }
}

async function* exportRows(
  deps: AdminMoneyCheckDependencies,
  context: CallContext,
  ids: readonly Id<'MoneyDifference'>[],
  columns: readonly MoneyDifferenceExportColumn[],
): AsyncGenerator<readonly (readonly ExportCell[])[]> {
  yield [[...HEADERS.base, ...columns.flatMap((column) => HEADERS[column])]];
  for (let start = 0; start < ids.length; start += EXPORT_CHUNK) {
    const chunk = ids.slice(start, start + EXPORT_CHUNK);
    const read = await deps.unitOfWork.run<readonly ListedDifference[], never>(
      context.market,
      async () => ok(await deps.list.byIds(context.market, chunk)),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('commission-payouts.money-differences-export: the read failed');
    const byId = new Map(read.value.map((row) => [row.id, row]));
    // In the order the ids were fixed (the list's sort), whatever order the read answers.
    const rows = chunk.flatMap((id) => byId.get(id) ?? []);
    const names = columns.includes('seller')
      ? await storeNamesOf(
          deps,
          context,
          rows.flatMap(({ sellerIds }) => sellerIds),
        )
      : new Map<Id<'Seller'>, string | null>();
    yield rows.map((row) => {
      const amount = amountAtStake(row.ours, row.stripe);
      return [
        row.id,
        row.check,
        row.kind,
        row.subjectType,
        row.subjectRef,
        decimal(row.ours),
        row.ours?.state ?? '',
        decimal(row.stripe),
        row.stripe?.state ?? '',
        decimal(amount),
        (row.ours ?? row.stripe)?.currency ?? '',
        statusOf(row),
        row.foundAt.toString(),
        ...columns.flatMap((column) => cellsOf(column, row, names)),
      ];
    });
  }
}
