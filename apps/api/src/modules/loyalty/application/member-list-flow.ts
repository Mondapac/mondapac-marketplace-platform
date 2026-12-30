import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  buildExportFile,
  checkExportSize,
  LIST_EXPORT_MAX_ROWS,
  parseExportColumns,
  parseExportFormat,
  type ExportCell,
  type ExportFile,
} from '../../../platform/list-export';
import {
  listPage,
  MAX_LIST_PAGE,
  MAX_PAGED_ROWS,
  pageWindow,
  parseInstantRange,
  parseListQuery,
  type ListPage,
} from '../../../platform/list-query';
import type { CustomerPoints } from '../contracts/loyalty-members.facade';
import { LOYALTY_MEMBER_EXPORT_STEP_UP } from '../contracts/step-up';
import { PointsMembersExported } from '../domain/audit';
import { monthOf } from '../domain/activities';
import {
  POINTS_MEMBER_EXPORT_COLUMNS,
  POINTS_MEMBER_SORTS,
  POINTS_MEMBER_VIEWS,
  type PointsMemberExportColumn,
  type PointsMemberFilter,
  type PointsMemberSort,
  type PointsMemberView,
} from '../domain/member-points';
import { moneyOfPoints } from '../domain/program-cost';
import type { FieldIssue } from '../domain/rewards';
import { adminOf } from './caller';
import type { MembersDependencies, MembersFailure } from './members-dependencies';
import type { MemberName } from './ports/member-peers';
import type { MemberEntry, MemberPoints } from './ports/member-points.reader';
import { invalid, proofOf, spendProof } from './program-flow';
import { openForRequest } from './ports/loyalty-policy';

// The members of the points program for admins (marketing PR 6.6): the super list with its export, one
// member with the ledger, and what the customers module asks. A name is read from identity for the rows
// shown and never kept; a search asks identity first, and is refused when identity cannot answer
// instead of showing a wrong list.

const logger = new Logger('LoyaltyMembers');

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
/** Chosen rows one export may name. */
export const POINTS_MEMBERS_EXPORT_MAX_ROWS = 200;
const EXPORT_CHUNK = 500;
const SEARCH = { min: 2, max: 80 };
const ENTRIES_PAGE = 25;
export const CUSTOMER_POINTS_MAX = 500;
const TARGET = 'points-program';

/** The keys that pick the members, shared by the list, the export and the saved filters. */
export const POINTS_MEMBER_FILTER_KEYS = [
  'minPoints',
  'maxPoints',
  'minPending',
  'joinedFrom',
  'joinedTo',
] as const;

export type MemberListInput = Readonly<
  Partial<
    Record<
      | 'view'
      /** A part of the buyer's name, or the account's id. */
      | 'q'
      | (typeof POINTS_MEMBER_FILTER_KEYS)[number]
      | 'sort'
      | 'direction'
      | 'page'
      | 'pageSize'
      | 'paging',
      unknown
    >
  >
>;

export interface MemberRow extends MemberPoints {
  /** Null when it cannot be read, the admin may not see it, or the buyer gave none. */
  readonly name: string | null;
  readonly email: string | null;
  readonly actions: readonly ('view' | 'correct')[];
}

/** Whether names could be read; without one, a missing name says nothing about the buyer. */
export type NamesState = 'shown' | 'hidden' | 'unavailable';

export interface MemberListPage extends ListPage<MemberRow> {
  readonly counts: Readonly<Record<PointsMemberView, number>>;
  /** The program is open: points are earned and can be corrected. */
  readonly open: boolean;
  /** The search matched more names than identity answers: narrow it. */
  readonly searchCapped: boolean;
  /** `hidden`: the admin may not see customers, so nobody has a name and a search finds nobody. */
  readonly names: NamesState;
}

const absent = (value: unknown): boolean => value === undefined || value === '';

type Selector = Omit<PointsMemberFilter, 'accountIds'> & { readonly search: string | null };

/** The view, the search and the filters; what is wrong goes into `fields`. */
export function parseSelector(input: MemberListInput, fields: FieldIssue[]): Selector {
  const digits = (path: string, value: unknown, signed = false): bigint | null => {
    if (absent(value)) return null;
    const shape = signed ? /^-?\d{1,12}$/ : /^\d{1,12}$/;
    if (typeof value === 'string' && shape.test(value)) return BigInt(value);
    fields.push({ path, code: 'format' });
    return null;
  };
  const view = absent(input.view)
    ? 'all'
    : (POINTS_MEMBER_VIEWS.find((one) => one === input.view) ?? null);
  if (view === null) fields.push({ path: 'view', code: 'value' });
  let search: string | null = null;
  if (!absent(input.q)) {
    const text = typeof input.q === 'string' ? input.q.trim() : '';
    const length = [...text].length;
    if (length >= SEARCH.min && length <= SEARCH.max) search = text;
    else fields.push({ path: 'q', code: 'length' });
  }
  const joined = parseInstantRange({ from: input.joinedFrom, to: input.joinedTo }, '');
  if (!joined.ok) {
    for (const { path, code } of joined.error.fields) {
      fields.push({ path: path === 'from' ? 'joinedFrom' : 'joinedTo', code });
    }
  }
  const minPoints = digits('minPoints', input.minPoints, true);
  const maxPoints = digits('maxPoints', input.maxPoints, true);
  if (minPoints !== null && maxPoints !== null && minPoints > maxPoints) {
    fields.push({ path: 'maxPoints', code: 'range' });
  }
  return {
    view: view ?? 'all',
    search,
    minPoints,
    maxPoints,
    minPending: digits('minPending', input.minPending),
    joinedFrom: joined.ok ? joined.value.from : null,
    joinedTo: joined.ok ? joined.value.to : null,
  };
}

interface Picked {
  readonly filter: PointsMemberFilter;
  readonly capped: boolean;
  /** The search asked for names the admin may not see. */
  readonly hidden: boolean;
}

/** Asks identity who the search names, outside any unit. The term is never logged. */
async function resolved(
  deps: MembersDependencies,
  context: CallContext,
  { search, ...filter }: Selector,
): Promise<Result<Picked, MembersFailure>> {
  if (search === null)
    return ok({ filter: { ...filter, accountIds: null }, capped: false, hidden: false });
  const id = parseId(search.toLowerCase());
  if (id.ok)
    return ok({ filter: { ...filter, accountIds: [id.value] }, capped: false, hidden: false });
  const found = await deps.people.search(context, search);
  if (found === 'unavailable') return err({ code: 'loyalty.unavailable' });
  if (found === 'denied')
    return ok({ filter: { ...filter, accountIds: [] }, capped: false, hidden: true });
  return ok({
    filter: { ...filter, accountIds: found.accountIds },
    capped: found.capped,
    hidden: false,
  });
}

type Names = Awaited<ReturnType<MembersDependencies['people']['names']>>;

const namesOf = (
  deps: MembersDependencies,
  context: CallContext,
  members: readonly MemberPoints[],
): Promise<Names> =>
  members.length === 0
    ? Promise.resolve(new Map<string, MemberName>())
    : deps.people.names(
        context,
        members.map(({ accountId }) => accountId),
      );

const stateOf = (names: Names): NamesState =>
  names === 'denied' ? 'hidden' : names === 'unavailable' ? 'unavailable' : 'shown';

const rowOf = (member: MemberPoints, names: Names, mayCorrect: boolean): MemberRow => {
  const known = typeof names === 'string' ? undefined : names.get(member.accountId);
  return {
    ...member,
    name: known?.displayName ?? null,
    email: known?.email ?? null,
    actions: ['view', ...(mayCorrect && member.closedAt === null ? (['correct'] as const) : [])],
  };
};

/** The key alone is not enough: nobody corrects while the program is not open or has no limits. */
async function mayCorrect(deps: MembersDependencies, context: CallContext): Promise<boolean> {
  if ((await openForRequest(deps, context)) === null) return false;
  // Only whether the Market has them at all: no admin's change adds or removes them.
  if ((await deps.policy.inForce(context.market))?.corrections == null) return false;
  return (await deps.mayCorrect.execute(context, {}).catch(() => ({ ok: false }))).ok;
}

/** One page of the members with the count of each tab. */
export async function listMembers(
  deps: MembersDependencies,
  context: CallContext,
  input: MemberListInput,
): Promise<Result<MemberListPage, MembersFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  const settings = deps.policy.program(market);
  if (settings === null) return err({ code: 'loyalty.unavailable' });
  const fields: FieldIssue[] = [];
  const selector = parseSelector(input, fields);
  const query = parseListQuery(input as Record<string, unknown>, {
    sorts: POINTS_MEMBER_SORTS,
    defaultSort: 'available',
    defaultPageSize: DEFAULT_PAGE_SIZE,
    maxPageSize: MAX_PAGE_SIZE,
    maxPage: MAX_LIST_PAGE,
  });
  if (!query.ok) fields.push(...query.error.fields);
  else if (query.value.page * query.value.pageSize > MAX_PAGED_ROWS) {
    fields.push({ path: 'page', code: 'too-deep' });
  }
  if (fields.length > 0 || !query.ok) return invalid(fields);
  const picked = await resolved(deps, context, selector);
  if (!picked.ok) return picked;
  const { filter, capped } = picked.value;
  const { sort: key, direction, paging } = query.value;
  const read = await deps.unitOfWork.run<
    {
      readonly rows: readonly MemberPoints[];
      readonly total: number | null;
      readonly counts: MemberListPage['counts'];
    },
    MembersFailure
  >(
    market,
    async () => {
      const counts: Partial<Record<PointsMemberView, number>> = {};
      for (const view of POINTS_MEMBER_VIEWS) {
        counts[view] = await deps.members.count(market, { ...NO_FILTER, view });
      }
      return ok({
        rows: await deps.members.page(market, filter, { key, direction }, pageWindow(query.value)),
        total: paging === 'pages' ? await deps.members.count(market, filter) : null,
        counts: counts as MemberListPage['counts'],
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const page = listPage(read.value.rows, query.value, read.value.total);
  const [names, correct] = await Promise.all([
    namesOf(deps, context, page.items),
    mayCorrect(deps, context),
  ]);
  return ok({
    ...page,
    items: page.items.map((member) => rowOf(member, names, correct)),
    counts: read.value.counts,
    open: (await openForRequest(deps, context)) !== null,
    searchCapped: capped,
    names: picked.value.hidden ? 'hidden' : stateOf(names),
  });
}

export const NO_FILTER: PointsMemberFilter = {
  view: 'all',
  minPoints: null,
  maxPoints: null,
  minPending: null,
  joinedFrom: null,
  joinedTo: null,
  accountIds: null,
};

// --- one member -----------------------------------------------------------------------------------

export interface MemberEntryView extends MemberEntry {
  /** The admin who made or approved a correction, by name. */
  readonly correctedByName: string | null;
}

export interface MemberView {
  /** A buyer without points has no `joinedAt`. */
  readonly member: Omit<MemberRow, 'joinedAt'> & { readonly joinedAt: Temporal.Instant | null };
  /** What the usable points give at best, in minor units; null: no reward gives money. */
  readonly worthMinor: bigint | null;
  readonly currency: string;
  readonly open: boolean;
  readonly names: NamesState;
  readonly entries: readonly MemberEntryView[];
  /** The `before` of the next page of entries; null on the last one. */
  readonly next: bigint | null;
  /** What this admin may still correct here alone; null when they may not correct. */
  readonly limits: {
    readonly maxPoints: number;
    readonly buyerMonth: { readonly limit: number; readonly used: number };
    readonly staffMonth: { readonly limit: number; readonly used: number };
  } | null;
}

/** One buyer's points with the ledger, the newest first. A buyer without points answers zeros. */
export async function viewMember(
  deps: MembersDependencies,
  context: CallContext,
  input: { readonly accountId?: unknown; readonly before?: unknown },
): Promise<Result<MemberView, MembersFailure>> {
  const adminId = adminOf(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const { market } = context;
  const settings = deps.policy.program(market);
  if (settings === null) return err({ code: 'loyalty.unavailable' });
  const parsed = typeof input.accountId === 'string' ? parseId<'Account'>(input.accountId) : null;
  if (parsed?.ok !== true) return invalid([{ path: 'accountId', code: 'format' }]);
  const accountId = parsed.value;
  const { before } = input;
  if (before !== undefined && (typeof before !== 'string' || !/^[1-9]\d{0,17}$/.test(before))) {
    return invalid([{ path: 'before', code: 'value' }]);
  }
  const [people, correct] = await Promise.all([
    deps.people.names(context, [accountId]),
    mayCorrect(deps, context),
  ]);
  const corrections = correct ? (await deps.policy.inForce(market))?.corrections : null;
  const read = await deps.unitOfWork.run<
    {
      readonly member: MemberPoints | null;
      readonly entries: readonly MemberEntry[];
      readonly worthMinor: bigint | null;
      readonly used: readonly [buyer: number, staff: number];
    },
    MembersFailure
  >(
    market,
    async () => {
      const now = deps.clock.now();
      const month = monthOf(now, settings.timeZone);
      const [member = null] = await deps.members.byIds(market, [accountId]);
      const from = before === undefined ? null : BigInt(before);
      const rewards = (await deps.programs.inForce(market, now))?.rewards ?? [];
      return ok({
        member,
        entries: await deps.members.entries(market, accountId, from, ENTRIES_PAGE + 1),
        worthMinor: moneyOfPoints(rewards, member?.available ?? 0n),
        used: [
          await deps.corrections.usedForBuyer(market, accountId, month),
          await deps.corrections.usedByAdmin(market, adminId, month),
        ],
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { member, worthMinor, used } = read.value;
  // Without points only identity knows that there is such a customer.
  if (member === null) {
    if (people === 'unavailable') return err({ code: 'loyalty.unavailable' });
    if (people === 'denied' || !people.has(accountId)) {
      return err({ code: 'loyalty.member-not-found' });
    }
  }
  const entries = read.value.entries.slice(0, ENTRIES_PAGE);
  const admins = await deps.peers.adminNames(context, [
    ...new Set(entries.flatMap(({ correction }) => correction?.by ?? [])),
  ]);
  const none = {
    accountId,
    available: 0n,
    pending: 0n,
    joinedAt: null,
    closedAt: null,
    lastChange: null,
  };
  const row = rowOf((member ?? none) as MemberPoints, people, correct);
  return ok({
    member: row,
    worthMinor,
    currency: settings.currency,
    open: (await openForRequest(deps, context)) !== null,
    names: stateOf(people),
    entries: entries.map((entry) => ({
      ...entry,
      correctedByName: entry.correction && (admins.get(entry.correction.by) ?? null),
    })),
    next: read.value.entries.length > ENTRIES_PAGE ? entries.at(-1)!.seq : null,
    limits:
      corrections == null || row.closedAt !== null
        ? null
        : {
            maxPoints: corrections.maxPoints,
            buyerMonth: { limit: corrections.buyerMonthPoints, used: used[0] },
            staffMonth: { limit: corrections.staffMonthPoints, used: used[1] },
          },
  });
}

// --- what customers asks --------------------------------------------------------------------------

/** The points of these accounts; one without a row has none. */
export async function customerPoints(
  deps: MembersDependencies,
  context: CallContext,
  accountIds: readonly Id<'Account'>[],
): Promise<Result<ReadonlyMap<string, CustomerPoints>, MembersFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  if ((await openForRequest(deps, context)) === null) return err({ code: 'loyalty.disabled' });
  if (accountIds.length > CUSTOMER_POINTS_MAX) {
    return err({ code: 'batch.too-large', max: CUSTOMER_POINTS_MAX });
  }
  const read = await deps.unitOfWork.run<readonly MemberPoints[], MembersFailure>(
    market,
    async () => ok(await deps.members.byIds(market, accountIds)),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const found = new Map<string, CustomerPoints>(read.value.map((one) => [one.accountId, one]));
  return ok(
    new Map(
      accountIds.map((id) => {
        const { available, pending } = found.get(id) ?? { available: 0n, pending: 0n };
        return [id, { available, pending }];
      }),
    ),
  );
}

export async function customersWithPoints(
  deps: MembersDependencies,
  context: CallContext,
  limit: number,
): Promise<
  Result<{ readonly accountIds: readonly Id<'Account'>[]; readonly more: boolean }, MembersFailure>
> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  if ((await openForRequest(deps, context)) === null) return err({ code: 'loyalty.disabled' });
  return deps.unitOfWork.run(
    market,
    async () => {
      const ids = await deps.members.withPoints(market, limit + 1);
      return ok({ accountIds: ids.slice(0, limit), more: ids.length > limit });
    },
    { readOnly: true },
  );
}

// --- the export -----------------------------------------------------------------------------------

export type MemberExportInput = MemberListInput & {
  readonly format?: unknown;
  /** Comma-separated optional columns, in the order the page shows them. */
  readonly columns?: unknown;
  /** The chosen members (account ids); without it the filter picks them. */
  readonly rowIds?: unknown;
};

const HEADERS: Readonly<Record<PointsMemberExportColumn, readonly string[]>> = {
  pending: ['Waiting points'],
  'last-change': ['Last change', 'Kind of change'],
  joined: ['Joined'],
  email: ['Email'],
  closed: ['Account deleted'],
  'member-id': ['Customer ID'],
};

function cellsOf(column: PointsMemberExportColumn, row: MemberRow): readonly ExportCell[] {
  switch (column) {
    case 'pending':
      return [Number(row.pending)];
    case 'last-change':
      return [row.lastChange?.at.toString() ?? null, row.lastChange?.kind ?? null];
    case 'joined':
      return [row.joinedAt.toString()];
    case 'email':
      return [row.email];
    case 'closed':
      return [row.closedAt?.toString() ?? null];
    case 'member-id':
      return [row.accountId];
  }
}

function parseRowIds(raw: unknown): Result<readonly Id<'Account'>[] | null, MembersFailure> {
  if (raw === undefined) return ok(null);
  if (!Array.isArray(raw) || raw.length === 0) return invalid([{ path: 'rowIds', code: 'type' }]);
  if (raw.length > POINTS_MEMBERS_EXPORT_MAX_ROWS) {
    return err({ code: 'batch.too-large', max: POINTS_MEMBERS_EXPORT_MAX_ROWS });
  }
  const ids = new Set<Id<'Account'>>();
  for (const entry of raw as unknown[]) {
    const id = typeof entry === 'string' ? parseId<'Account'>(entry) : null;
    if (id?.ok !== true) return invalid([{ path: 'rowIds', code: 'format' }]);
    ids.add(id.value);
  }
  return ok([...ids]);
}

/**
 * The members of the list as a CSV or XLSX file: the chosen rows (at most 200; one that is not there is
 * left out) or what the filter matches, at most 10,000. The code is spent in the unit that fixes the
 * rows and writes the audit row, which holds the count, never the filter. Names are read again for each
 * chunk, by the admin's own rights; when identity cannot answer the export is refused before the code
 * is spent.
 */
export async function exportMembers(
  deps: MembersDependencies,
  context: CallContext,
  input: MemberExportInput,
): Promise<Result<ExportFile, MembersFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  if (deps.policy.program(market) === null) return err({ code: 'loyalty.unavailable' });
  const format = parseExportFormat(input.format);
  if (!format.ok) return format;
  const columns = parseExportColumns(input.columns, POINTS_MEMBER_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const chosen = parseRowIds(input.rowIds);
  if (!chosen.ok) return chosen;
  const fields: FieldIssue[] = [];
  const selector = parseSelector(chosen.value === null ? input : {}, fields);
  const query = parseListQuery(
    { sort: input.sort, direction: input.direction },
    {
      sorts: POINTS_MEMBER_SORTS,
      defaultSort: 'available',
      defaultPageSize: 1,
      maxPageSize: 1,
      maxPage: 1,
    },
  );
  if (!query.ok) fields.push(...query.error.fields);
  if (fields.length > 0 || !query.ok) return invalid(fields);
  const picked = await resolved(deps, context, selector);
  if (!picked.ok) return picked;
  // A search that matched more names than identity answers would export only part of the list.
  if (picked.value.capped) return invalid([{ path: 'q', code: 'too-broad' }]);
  if (picked.value.hidden) return err({ code: 'access.denied' });
  const { filter } = picked.value;
  const sort: PointsMemberSort = { key: query.value.sort, direction: query.value.direction };
  const select = async (limit: number): Promise<readonly MemberPoints[]> => {
    if (chosen.value === null) {
      return deps.members.page(market, filter, sort, { offset: 0, limit });
    }
    const found = await deps.members.byIds(market, chosen.value);
    return chosen.value.flatMap((id) => found.find(({ accountId }) => accountId === id) ?? []);
  };
  const first = await deps.unitOfWork.run<readonly MemberPoints[], MembersFailure>(
    market,
    async () => ok(await select(1)),
    { readOnly: true },
  );
  if (!first.ok) return first;
  const known = await namesOf(deps, context, first.value.slice(0, 1));
  if (known === 'unavailable') return err({ code: 'loyalty.unavailable' });
  const fixed = await deps.unitOfWork.run<readonly Id<'Account'>[], MembersFailure>(
    market,
    async () => {
      const proof = await spendProof(deps, context, LOYALTY_MEMBER_EXPORT_STEP_UP);
      if (!proof.ok) return proof;
      const rows = await select(LIST_EXPORT_MAX_ROWS + 1);
      if (rows.length > LIST_EXPORT_MAX_ROWS) {
        const size = checkExportSize(rows.length, await deps.members.count(market, filter));
        if (!size.ok) return size;
      }
      await deps.audit.record(
        context,
        PointsMembersExported.entry(TARGET, {
          after: {
            format: format.value,
            rowCount: rows.length,
            selection: chosen.value === null ? 'filter' : 'rows',
            withNames: stateOf(known) === 'shown',
            withEmail: columns.value.includes('email'),
            ...proofOf(proof.value),
          },
        }),
      );
      return ok(rows.map(({ accountId }) => accountId));
    },
  );
  logger.log({
    msg: 'loyalty.export-members',
    outcome: fixed.ok ? 'done' : fixed.error.code,
    marketId: market.marketId,
    correlationId: context.correlationId,
  });
  if (!fixed.ok) return fixed;
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'points-members',
      sheetName: 'Members',
      day: deps.clock.now().toString().slice(0, 10),
      groups: exportRows(deps, context, fixed.value, columns.value),
      sheetWriter: deps.sheetWriter,
    }),
  );
}

async function* exportRows(
  deps: MembersDependencies,
  context: CallContext,
  ids: readonly Id<'Account'>[],
  columns: readonly PointsMemberExportColumn[],
): AsyncGenerator<readonly (readonly ExportCell[])[]> {
  yield [['Member', 'Points', ...columns.flatMap((column) => HEADERS[column])]];
  for (let start = 0; start < ids.length; start += EXPORT_CHUNK) {
    const chunk = ids.slice(start, start + EXPORT_CHUNK);
    const read = await deps.unitOfWork.run<readonly MemberPoints[], never>(
      context.market,
      async () => ok(await deps.members.byIds(context.market, chunk)),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('unreachable: the unit has no failure');
    const byId = new Map(read.value.map((member) => [member.accountId, member]));
    // In the order fixed above, whatever order the read answers.
    const members = chunk.flatMap((id) => byId.get(id) ?? []);
    const names = await namesOf(deps, context, members);
    // The download breaks off: a file that lost its names halfway must not look whole.
    if (names === 'unavailable') throw new Error('loyalty.export-members: names unavailable');
    yield members
      .map((member) => rowOf(member, names, false))
      .map((row) => [
        row.name ?? row.accountId,
        Number(row.available),
        ...columns.flatMap((column) => cellsOf(column, row)),
      ]);
  }
}
