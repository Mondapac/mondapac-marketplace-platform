import { Logger } from '@nestjs/common';
import { err, minorUnitExponent, ok, parseId, pickText } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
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
  heldKeys,
  listPage,
  MAX_PAGED_ROWS,
  pageWindow,
  parseInstantRange,
  parseListQuery,
  rowActions,
  type ListPage,
  type RowActionRule,
} from '../../../platform/list-query';
import { MEMBERSHIPS_MEMBER_GRANT, MEMBERSHIPS_PLAN_MANAGE } from '../contracts/permissions';
import { MEMBERSHIPS_MEMBER_EXPORT_STEP_UP } from '../contracts/step-up';
import type { PlanRef } from '../contracts/memberships.facade';
import { MembersExported } from '../domain/audit';
import type { ValueIssue } from '../domain/entitlements';
import {
  ENDING_SOON_DAYS,
  MEMBER_EXPORT_COLUMNS,
  MEMBER_LIST_SOURCES,
  MEMBER_LIST_VIEWS,
  MEMBER_SORT_KEYS,
  type MemberExportColumn,
  type MemberListFilter,
  type MemberListView,
  type MemberRowAction,
  type MemberSort,
} from '../domain/member-list';
import type { ProgramAudience, ProgramStatus } from '../domain/programs';
import { PROGRAMS_LIMIT, type ProgramPlans } from './member-evaluation';
import type { MembersDependencies } from './members-dependencies';
import type { MembershipsFailure } from './memberships-failure';
import { adminAccountId, stepUpFailure } from './memberships-flow';
import type { BuyerName } from './ports/member-directory';
import type { PlanCount } from './ports/member-list.reader';
import type { MemberKey, MemberRecord } from './ports/members.repository';
import type { PlanDetail } from './ports/plan-builder.repository';

// The admin Members list and its export (membership plan v5.2 section 14, example 8; build PR 1.2):
// buyers and sellers with a row in a program. A name is read from its owner for the rows shown and
// never kept; a search asks the owners first, and one that cannot answer refuses the request instead
// of showing a wrong list.

const logger = new Logger('MemberListFlow');

const DEFAULT_PAGE_SIZE = 25;
export const MEMBERS_MAX_PAGE_SIZE = 100;
/** Chosen rows one export may name. */
export const MEMBERS_EXPORT_MAX_ROWS = 200;
const EXPORT_CHUNK = 500;
const SEARCH = { min: 2, max: 80 };

export interface MemberListInput {
  readonly view?: unknown;
  /** A part of the buyer's name or of the store name, or a member id. */
  readonly q?: unknown;
  readonly programId?: unknown;
  readonly planId?: unknown;
  readonly source?: unknown;
  readonly untilFrom?: unknown;
  readonly untilTo?: unknown;
  /** Minor units of the Market's currency, digits only; both ends included. */
  readonly minSpend?: unknown;
  readonly maxSpend?: unknown;
  readonly minOrders?: unknown;
  readonly sort?: unknown;
  readonly direction?: unknown;
  readonly page?: unknown;
  readonly pageSize?: unknown;
  readonly paging?: unknown;
}
/** The keys that pick the members, shared by the list, the export and the saved filters. */
export const MEMBER_FILTER_KEYS = [
  'programId',
  'planId',
  'source',
  'untilFrom',
  'untilTo',
  'minSpend',
  'maxSpend',
  'minOrders',
] as const;

export interface MemberRow {
  /** `<program id>:<member id>`: a member may be in several programs. */
  readonly rowId: string;
  readonly memberId: string;
  readonly audience: ProgramAudience;
  /** The buyer's or the store's name; null when it cannot be read or the buyer gave none. */
  readonly name: string | null;
  /** A buyer's address, only for an admin who may see customers. */
  readonly email: string | null;
  readonly program: { readonly id: string; readonly name: string };
  readonly plan: PlanRef | null;
  readonly source: NonNullable<MemberRecord['plan']>['kind'] | null;
  readonly since: Temporal.Instant | null;
  readonly until: Temporal.Instant | null;
  readonly pause: { readonly at: Temporal.Instant; readonly reason: string } | null;
  readonly activity: {
    readonly days: number;
    readonly spendMinor: bigint;
    readonly currency: string;
    readonly orders: number;
  } | null;
  readonly actions: readonly MemberRowAction[];
}

export interface ProgramOption {
  readonly id: string;
  readonly name: string;
  readonly audience: ProgramAudience;
  readonly status: ProgramStatus;
  readonly timeZone: string;
  readonly plans: readonly {
    readonly id: string;
    readonly name: string;
    readonly rank: number;
    /** An admin may give it to a buyer. */
    readonly grantable: boolean;
    /** The members on it, by what gives it. */
    readonly members: readonly { readonly source: string; readonly count: number }[];
  }[];
}

export interface MemberListPage extends ListPage<MemberRow> {
  readonly counts: Readonly<Record<MemberListView, number>>;
  readonly programs: readonly ProgramOption[];
  /** The search matched more names than their owner answers: narrow it. */
  readonly searchCapped: boolean;
  /** The admin may not see customers, so buyers have no name and no search by name. */
  readonly buyerNamesHidden: boolean;
  /** The Market's currency, of the spend filters (a page may have no row that names it). */
  readonly currency: string;
}

export interface MemberSelector {
  readonly view: MemberListView;
  readonly filter: MemberListFilter;
  readonly search: string | null;
}

const invalid = (fields: readonly ValueIssue[]): Result<never, MembershipsFailure> =>
  err({ code: 'validation.failed', fields });

export const NO_FILTER: MemberListFilter = {
  audience: null,
  programId: null,
  planId: null,
  source: null,
  paused: null,
  untilFrom: null,
  untilTo: null,
  minSpend: null,
  maxSpend: null,
  minOrders: null,
  memberIds: null,
};

const inDays = (now: Temporal.Instant, days: number) => now.add({ hours: days * 24 });

const viewFilter = (view: MemberListView, now: Temporal.Instant): Partial<MemberListFilter> =>
  ({
    all: {},
    buyers: { audience: 'buyer' },
    sellers: { audience: 'seller' },
    given: { source: 'admin' },
    'ending-soon': { untilFrom: now, untilTo: inDays(now, ENDING_SOON_DAYS) },
    paused: { paused: true },
  })[view] as Partial<MemberListFilter>;

const absent = (value: unknown): boolean => value === undefined || value === '';

/** The view, the search and the filters; what is wrong goes into `fields`. */
export function parseMemberSelector(input: MemberListInput, fields: ValueIssue[]): MemberSelector {
  const oneOf = <T extends string>(path: string, value: unknown, list: readonly T[]): T | null => {
    if (absent(value)) return null;
    const found = list.find((entry) => entry === value) ?? null;
    if (found === null) fields.push({ path, code: 'value' });
    return found;
  };
  const id = <T extends string>(path: string, value: unknown): Id<T> | null => {
    if (absent(value)) return null;
    const parsed = typeof value === 'string' ? parseId<T>(value.trim().toLowerCase()) : null;
    if (parsed?.ok === true) return parsed.value;
    fields.push({ path, code: 'format' });
    return null;
  };
  const digits = (path: string, value: unknown, max: number): bigint | null => {
    if (absent(value)) return null;
    if (typeof value === 'string' && /^[0-9]+$/.test(value) && value.length <= max) {
      return BigInt(value);
    }
    fields.push({ path, code: 'format' });
    return null;
  };
  let search: string | null = null;
  if (!absent(input.q)) {
    const text = typeof input.q === 'string' ? input.q.trim() : '';
    const length = [...text].length;
    if (length >= SEARCH.min && length <= SEARCH.max) search = text;
    else fields.push({ path: 'q', code: 'length' });
  }
  const until = parseInstantRange({ from: input.untilFrom, to: input.untilTo }, '');
  if (!until.ok) {
    fields.push(
      ...until.error.fields.map(({ path, code }) => ({
        path: path === 'from' ? 'untilFrom' : 'untilTo',
        code,
      })),
    );
  }
  const minSpend = digits('minSpend', input.minSpend, 15);
  const maxSpend = digits('maxSpend', input.maxSpend, 15);
  if (minSpend !== null && maxSpend !== null && minSpend > maxSpend) {
    fields.push({ path: 'maxSpend', code: 'range' });
  }
  const minOrders = digits('minOrders', input.minOrders, 6);
  return {
    view: oneOf('view', input.view, MEMBER_LIST_VIEWS) ?? 'all',
    search,
    filter: {
      ...NO_FILTER,
      programId: id<'MembershipProgram'>('programId', input.programId),
      planId: id<'MembershipPlan'>('planId', input.planId),
      source: oneOf('source', input.source, MEMBER_LIST_SOURCES),
      untilFrom: until.ok ? until.value.from : null,
      untilTo: until.ok ? until.value.to : null,
      minSpend,
      maxSpend,
      minOrders: minOrders === null ? null : Number(minOrders),
    },
  };
}

/** The view and the filters together; null when the two exclude each other. */
function withView(
  view: MemberListView,
  filter: MemberListFilter,
  now: Temporal.Instant,
): MemberListFilter | null {
  const own = viewFilter(view, now);
  if (own.source != null && filter.source !== null && filter.source !== own.source) return null;
  const latest = (a: Temporal.Instant | null, b: Temporal.Instant | null, sign: 1 | -1) =>
    a === null || b === null
      ? (a ?? b)
      : (a.epochMilliseconds - b.epochMilliseconds) * sign > 0
        ? a
        : b;
  return {
    ...filter,
    ...own,
    untilFrom: latest(filter.untilFrom, own.untilFrom ?? null, 1),
    untilTo: latest(filter.untilTo, own.untilTo ?? null, -1),
  };
}

interface Searched {
  readonly memberIds: readonly string[] | null;
  readonly capped: boolean;
}

/** Asks identity and sellers who the search names, outside any unit. The term is never logged. */
async function resolveSearch(
  deps: MembersDependencies,
  context: CallContext,
  search: string | null,
): Promise<Result<Searched, MembershipsFailure>> {
  if (search === null) return ok({ memberIds: null, capped: false });
  const id = parseId(search.toLowerCase());
  if (id.ok) return ok({ memberIds: [id.value], capped: false });
  const [buyers, stores] = await Promise.all([
    deps.buyers.search(context, search).catch(() => 'unavailable' as const),
    deps.storeSearch.search(context, search).catch(() => 'unavailable' as const),
  ]);
  if (buyers === 'unavailable' || stores === 'unavailable') {
    logger.warn({
      msg: 'memberships.member-search.lookup-failed',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'memberships.unavailable' });
  }
  const found = buyers === 'denied' ? { ids: [], capped: false } : buyers;
  return ok({
    memberIds: [...found.ids, ...stores.ids],
    capped: found.capped || stores.capped,
  });
}

export interface MemberNames {
  readonly buyers: ReadonlyMap<string, BuyerName>;
  readonly stores: ReadonlyMap<string, string | null>;
  readonly hidden: boolean;
  /** identity or sellers did not answer: the names they own are missing. */
  readonly unavailable: boolean;
}

/** The names of the members, each from its owner; one that cannot answer leaves them out. */
export async function namesOfMembers(
  deps: MembersDependencies,
  context: CallContext,
  members: readonly { readonly memberId: string; readonly audience: ProgramAudience }[],
): Promise<MemberNames> {
  const idsOf = <T extends string>(audience: ProgramAudience) => [
    ...new Set(members.filter((m) => m.audience === audience).map((m) => m.memberId as Id<T>)),
  ];
  const accounts = idsOf<'Account'>('buyer');
  const sellers = idsOf<'Seller'>('seller');
  const [buyers, stores] = await Promise.all([
    accounts.length === 0
      ? new Map<Id<'Account'>, BuyerName>()
      : deps.buyers.names(context, accounts).catch(() => 'unavailable' as const),
    sellers.length === 0
      ? new Map<Id<'Seller'>, string | null>()
      : deps.sellers.storeNames(context, sellers).catch(() => 'unavailable' as const),
  ]);
  return {
    buyers: typeof buyers === 'string' ? new Map() : buyers,
    stores: typeof stores === 'string' ? new Map() : stores,
    hidden: buyers === 'denied',
    unavailable: buyers === 'unavailable' || stores === 'unavailable',
  };
}

/** Whether an admin may give the plan to a buyer: in force, and more than what everyone has. */
export const isGrantable = (audience: ProgramAudience, plan: PlanDetail): boolean =>
  audience === 'buyer' && plan.live !== null && plan.retiredAt === null && !plan.isDefault;

/** Every program of the Market with its plans, inside a unit. */
export async function allPrograms(
  deps: MembersDependencies,
  market: MarketContext,
): Promise<readonly ProgramPlans[]> {
  const programs = await deps.planBuilder.listPrograms(market, PROGRAMS_LIMIT);
  if (programs.length === 0) return [];
  const plans = await deps.planBuilder.plansOf(
    market,
    programs.map((program) => program.id),
  );
  return programs.map((program) => ({
    program,
    plans: plans.filter((plan) => plan.programId === program.id),
  }));
}

/** The plan by its live name, else its draft's. */
export function planNameOf(
  deps: MembersDependencies,
  market: MarketContext,
  { id, key, live, draft }: PlanDetail,
): PlanRef {
  const names = (live ?? draft)?.content.presentation?.names;
  const name = pickText(names, 'en', deps.marketFacts.of(market).defaultLocale) ?? key;
  return { id, key, name };
}

export function programOptions(
  deps: MembersDependencies,
  market: MarketContext,
  programs: readonly ProgramPlans[],
  counts: readonly PlanCount[],
): readonly ProgramOption[] {
  return programs.map(({ program, plans }) => ({
    id: program.id,
    name: program.name,
    audience: program.audience,
    status: program.status,
    timeZone: program.timeZone,
    plans: plans.map((plan) => ({
      id: plan.id,
      name: planNameOf(deps, market, plan).name,
      rank: plan.rank,
      grantable: program.status !== 'retired' && isGrantable(program.audience, plan),
      members: counts
        .filter((count) => count.planId === plan.id && count.kind !== null)
        .map((count) => ({ source: count.kind as string, count: count.members })),
    })),
  }));
}

/**
 * The row Actions menu. A buyer's plan is given with `member.grant`; a seller's plan is what its
 * entitlements rest on and is changed on the seller's own page, with `plan.manage`.
 */
export const MEMBER_ROW_RULES: readonly RowActionRule<{
  readonly audience: ProgramAudience;
  readonly paused: boolean;
}>[] = [
  { id: 'view', permission: null },
  {
    id: 'grant',
    permission: MEMBERSHIPS_MEMBER_GRANT.key,
    when: (row) => row.audience === 'buyer' && !row.paused,
  },
  {
    id: 'pause',
    permission: MEMBERSHIPS_MEMBER_GRANT.key,
    when: (row) => row.audience === 'buyer' && !row.paused,
  },
  {
    id: 'resume',
    permission: MEMBERSHIPS_MEMBER_GRANT.key,
    when: (row) => row.audience === 'buyer' && row.paused,
  },
  {
    id: 'change-plan',
    permission: MEMBERSHIPS_PLAN_MANAGE.key,
    when: (row) => row.audience === 'seller',
  },
];

export const rowIdOf = (key: MemberKey): string => `${key.programId}:${key.memberId}`;

export function rowsOf(
  deps: MembersDependencies,
  market: MarketContext,
  members: readonly MemberRecord[],
  programs: readonly ProgramPlans[],
  names: MemberNames,
  granted: ReadonlySet<string>,
): readonly MemberRow[] {
  const { currency } = deps.marketFacts.of(market);
  return members.flatMap((member): MemberRow[] => {
    const entry = programs.find(({ program }) => program.id === member.programId);
    if (entry === undefined) return [];
    const { program, plans } = entry;
    const plan = plans.find((candidate) => candidate.id === member.plan?.id);
    const buyer = names.buyers.get(member.memberId);
    const paused = member.pause !== null;
    return [
      {
        rowId: rowIdOf(member),
        memberId: member.memberId,
        audience: program.audience,
        name:
          program.audience === 'buyer'
            ? (buyer?.displayName ?? null)
            : (names.stores.get(member.memberId) ?? null),
        email: buyer?.email ?? null,
        program: { id: program.id, name: program.name },
        plan: plan === undefined ? null : planNameOf(deps, market, plan),
        source: member.plan?.kind ?? null,
        since: member.plan?.since ?? null,
        until: member.plan?.until ?? null,
        pause: member.pause === null ? null : { at: member.pause.at, reason: member.pause.reason },
        activity: member.activity === null ? null : { ...member.activity, currency },
        actions: rowActions(
          { audience: program.audience, paused },
          MEMBER_ROW_RULES,
          granted,
        ) as MemberRowAction[],
      },
    ];
  });
}

/** One page of the Members list with the count of each tab, the programs and their plans. */
export async function listMembers(
  deps: MembersDependencies,
  context: CallContext,
  input: MemberListInput,
): Promise<Result<MemberListPage, MembershipsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  const fields: ValueIssue[] = [];
  const selector = parseMemberSelector(input, fields);
  const query = parseListQuery(input as Record<string, unknown>, {
    sorts: MEMBER_SORT_KEYS,
    defaultSort: 'since',
    defaultPageSize: DEFAULT_PAGE_SIZE,
    maxPageSize: MEMBERS_MAX_PAGE_SIZE,
    maxPage: MAX_PAGED_ROWS,
  });
  if (!query.ok) fields.push(...query.error.fields);
  else if (query.value.page * query.value.pageSize > MAX_PAGED_ROWS) {
    fields.push({ path: 'page', code: 'too-deep' });
  }
  if (fields.length > 0 || !query.ok) return invalid(fields);
  const searched = await resolveSearch(deps, context, selector.search);
  if (!searched.ok) return searched;
  const now = deps.clock.now();
  const filter = withView(
    selector.view,
    { ...selector.filter, memberIds: searched.value.memberIds },
    now,
  );
  const sort: MemberSort = { key: query.value.sort, direction: query.value.direction };
  const read = await deps.unitOfWork.run<
    {
      readonly rows: readonly MemberRecord[];
      readonly total: number | null;
      readonly programs: readonly ProgramPlans[];
      readonly planCounts: readonly PlanCount[];
      readonly endingSoon: number;
      readonly paused: number;
    },
    MembershipsFailure
  >(
    market,
    async () => {
      const programs = await allPrograms(deps, market);
      const of = (view: MemberListView) =>
        deps.list.count(market, { ...NO_FILTER, ...viewFilter(view, now) });
      return ok({
        programs,
        planCounts: await deps.list.planCounts(market),
        endingSoon: await of('ending-soon'),
        paused: await of('paused'),
        rows:
          filter === null
            ? []
            : await deps.list.page(market, filter, sort, pageWindow(query.value)),
        total:
          query.value.paging !== 'pages'
            ? null
            : filter === null
              ? 0
              : await deps.list.count(market, filter),
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { programs, planCounts } = read.value;
  const page = listPage(read.value.rows, query.value, read.value.total);
  const audienceOf = (programId: string) =>
    programs.find(({ program }) => program.id === programId)?.program.audience ?? 'buyer';
  const [names, granted] = await Promise.all([
    namesOfMembers(
      deps,
      context,
      page.items.map(({ memberId, programId }) => ({ memberId, audience: audienceOf(programId) })),
    ),
    page.items.length === 0 ? new Set<string>() : heldKeys(context, deps.probes),
  ]);
  const sum = (keep: (count: PlanCount) => boolean) =>
    planCounts.filter(keep).reduce((total, count) => total + count.members, 0);
  return ok({
    ...page,
    items: rowsOf(deps, market, page.items, programs, names, granted),
    counts: {
      all: sum(() => true),
      buyers: sum((count) => audienceOf(count.programId) === 'buyer'),
      sellers: sum((count) => audienceOf(count.programId) === 'seller'),
      given: sum((count) => count.kind === 'admin'),
      'ending-soon': read.value.endingSoon,
      paused: read.value.paused,
    },
    programs: programOptions(deps, market, programs, planCounts),
    searchCapped: searched.value.capped,
    buyerNamesHidden: names.hidden,
    currency: deps.marketFacts.of(market).currency,
  });
}

// --- the export --------------------------------------------------------------------------------

export interface MemberExportInput extends MemberListInput {
  readonly format?: unknown;
  /** Comma-separated optional columns, in the order the page shows them. */
  readonly columns?: unknown;
  /** The chosen rows (`rowId`); without it the filter picks the members. */
  readonly rowIds?: unknown;
}

const HEADERS: Readonly<Record<MemberExportColumn, readonly string[]>> = {
  program: ['Program'],
  source: ['Source'],
  spend: ['Spend', 'Currency', 'Spend days'],
  orders: ['Orders'],
  since: ['Since'],
  until: ['Until'],
  email: ['Email'],
  paused: ['Paused since'],
  'member-id': ['Member ID'],
};

/** The words of a member's way in, as the page shows them. */
export const SOURCE_LABELS: Readonly<Record<string, string>> = {
  orders: 'By orders',
  pass: 'Pass',
  points: 'Taken with points',
  admin: 'Given by an admin',
  invite: 'Invite',
  default: 'Everyone',
};

/** Minor units as a decimal amount of the currency (`12345` AUD is `123.45`), exact. */
function decimalOf(amountMinor: bigint, currency: string): string {
  const digits = minorUnitExponent(currency);
  if (digits === 0) return amountMinor.toString();
  const text = amountMinor.toString().padStart(digits + 1, '0');
  return `${text.slice(0, -digits)}.${text.slice(-digits)}`;
}

function cellsOf(column: MemberExportColumn, row: MemberRow): readonly ExportCell[] {
  switch (column) {
    case 'program':
      return [row.program.name];
    case 'source':
      return [row.source === null ? null : (SOURCE_LABELS[row.source] ?? row.source)];
    case 'spend':
      return row.activity === null
        ? [null, null, null]
        : [
            decimalOf(row.activity.spendMinor, row.activity.currency),
            row.activity.currency,
            row.activity.days,
          ];
    case 'orders':
      return [row.activity?.orders ?? null];
    case 'since':
      return [row.since?.toString() ?? null];
    case 'until':
      return [row.until?.toString() ?? null];
    case 'email':
      return [row.email];
    case 'paused':
      return [row.pause?.at.toString() ?? null];
    case 'member-id':
      return [row.memberId];
  }
}

function parseRowIds(raw: unknown): Result<readonly MemberKey[] | null, MembershipsFailure> {
  if (raw === undefined) return ok(null);
  if (!Array.isArray(raw) || raw.length === 0) return invalid([{ path: 'rowIds', code: 'type' }]);
  if (raw.length > MEMBERS_EXPORT_MAX_ROWS) {
    return err({ code: 'batch.too-large', max: MEMBERS_EXPORT_MAX_ROWS });
  }
  const keys = new Map<string, MemberKey>();
  for (const entry of raw as unknown[]) {
    const [program, member, ...rest] = typeof entry === 'string' ? entry.split(':') : [];
    const programId = parseId<'MembershipProgram'>(program ?? '');
    const memberId = parseId<'Account'>(member ?? '');
    if (!programId.ok || !memberId.ok || rest.length > 0) {
      return invalid([{ path: 'rowIds', code: 'format' }]);
    }
    const key = { programId: programId.value, memberId: memberId.value };
    keys.set(rowIdOf(key), key);
  }
  return ok([...keys.values()]);
}

/**
 * The members of the list as a CSV or XLSX file: the chosen rows (at most 200; one that is not there
 * any more is left out) or what the filter matches, at most 10,000. The code is spent in the unit
 * that fixes the rows and writes the audit row, which holds the count, never the filter. Names and
 * addresses are read again for each chunk, by the admin's own rights; when their owner cannot answer
 * the export is refused before the code is spent.
 */
export async function exportMembers(
  deps: MembersDependencies,
  context: CallContext,
  input: MemberExportInput,
): Promise<Result<ExportFile, MembershipsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  const format = parseExportFormat(input.format);
  if (!format.ok) return format;
  const columns = parseExportColumns(input.columns, MEMBER_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const chosen = parseRowIds(input.rowIds);
  if (!chosen.ok) return chosen;
  const fields: ValueIssue[] = [];
  const selector = parseMemberSelector(chosen.value === null ? input : {}, fields);
  const query = parseListQuery(
    { sort: input.sort, direction: input.direction },
    {
      sorts: MEMBER_SORT_KEYS,
      defaultSort: 'since',
      defaultPageSize: 1,
      maxPageSize: 1,
      maxPage: 1,
    },
  );
  if (!query.ok) fields.push(...query.error.fields);
  if (fields.length > 0 || !query.ok) return invalid(fields);
  const searched = await resolveSearch(deps, context, selector.search);
  if (!searched.ok) return searched;
  // A search that matched more names than it can carry would export only part of the list.
  if (searched.value.capped) return invalid([{ path: 'q', code: 'too-broad' }]);
  const now = deps.clock.now();
  const filter = withView(
    selector.view,
    { ...selector.filter, memberIds: searched.value.memberIds },
    now,
  );
  const sort = { key: query.value.sort, direction: query.value.direction };
  // A file without its names is no use, so their owners must answer before the code is spent.
  const first = await deps.unitOfWork.run<
    { readonly members: readonly MemberRecord[]; readonly programs: readonly ProgramPlans[] },
    MembershipsFailure
  >(
    market,
    async () => {
      const size = { offset: 0, limit: EXPORT_CHUNK };
      let members: readonly MemberRecord[] = [];
      if (chosen.value !== null) members = await deps.list.byKeys(market, chosen.value);
      else if (filter !== null) members = await deps.list.page(market, filter, sort, size);
      return ok({ members, programs: await allPrograms(deps, market) });
    },
    { readOnly: true },
  );
  if (!first.ok) return first;
  const known = await namesOfMembers(
    deps,
    context,
    withAudience(first.value.members, first.value.programs),
  );
  if (known.unavailable) return err({ code: 'memberships.unavailable' });
  const picked = await deps.unitOfWork.run<
    { readonly keys: readonly MemberKey[]; readonly programs: readonly ProgramPlans[] },
    MembershipsFailure
  >(market, async () => {
    const spent = await deps.stepUp.consume(context, MEMBERSHIPS_MEMBER_EXPORT_STEP_UP);
    if (!spent.ok) return err(stepUpFailure(spent.error));
    let rows: readonly MemberRecord[] = [];
    if (chosen.value !== null) {
      const found = await deps.list.byKeys(market, chosen.value);
      rows = chosen.value.flatMap(
        (key) => found.find((member) => rowIdOf(member) === rowIdOf(key)) ?? [],
      );
    } else if (filter !== null) {
      rows = await deps.list.page(market, filter, sort, {
        offset: 0,
        limit: LIST_EXPORT_MAX_ROWS + 1,
      });
      if (rows.length > LIST_EXPORT_MAX_ROWS) {
        const size = checkExportSize(rows.length, await deps.list.count(market, filter));
        if (!size.ok) return size;
      }
    }
    await deps.audit.record(
      context,
      MembersExported.entry('members-export', {
        after: {
          format: format.value,
          rowCount: rows.length,
          selection: chosen.value === null ? 'filter' : 'rows',
        },
      }),
    );
    return ok({
      keys: rows.map(({ programId, memberId }) => ({ programId, memberId })),
      programs: await allPrograms(deps, market),
    });
  });
  logger.log({
    msg: 'memberships.export-members',
    outcome: picked.ok ? 'done' : picked.error.code,
    marketId: market.marketId,
    correlationId: context.correlationId,
  });
  if (!picked.ok) return picked;
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'members',
      sheetName: 'Members',
      day: now.toString().slice(0, 10),
      groups: exportRows(deps, context, picked.value.keys, picked.value.programs, columns.value),
      sheetWriter: deps.sheetWriter,
    }),
  );
}

/** The members with what their programs are for: it says who owns the name. */
function withAudience(
  members: readonly MemberRecord[],
  programs: readonly ProgramPlans[],
): readonly { readonly memberId: string; readonly audience: ProgramAudience }[] {
  const audienceOf = new Map(programs.map(({ program }) => [program.id, program.audience]));
  return members.map(({ memberId, programId }) => ({
    memberId,
    audience: audienceOf.get(programId) ?? 'buyer',
  }));
}

async function* exportRows(
  deps: MembersDependencies,
  context: CallContext,
  keys: readonly MemberKey[],
  programs: readonly ProgramPlans[],
  columns: readonly MemberExportColumn[],
): AsyncGenerator<readonly (readonly ExportCell[])[]> {
  const { market } = context;
  yield [['Member', 'Type', 'Level', ...columns.flatMap((column) => HEADERS[column])]];
  for (let start = 0; start < keys.length; start += EXPORT_CHUNK) {
    const chunk = keys.slice(start, start + EXPORT_CHUNK);
    const read = await deps.unitOfWork.run<readonly MemberRecord[], never>(
      market,
      async () => ok(await deps.list.byKeys(market, chunk)),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('unreachable: the unit has no failure');
    const byId = new Map(read.value.map((member) => [rowIdOf(member), member]));
    // In the order fixed above, whatever order the read answers.
    const members = chunk.flatMap((key) => byId.get(rowIdOf(key)) ?? []);
    const names = await namesOfMembers(deps, context, withAudience(members, programs));
    // The download breaks off: a file that lost its names halfway must not look whole.
    if (names.unavailable) throw new Error('memberships.export-members: names unavailable');
    yield rowsOf(deps, market, members, programs, names, new Set()).map((row) => [
      row.name ?? row.memberId,
      row.audience === 'buyer' ? 'Buyer' : 'Seller',
      row.pause === null ? (row.plan?.name ?? null) : 'Paused',
      ...columns.flatMap((column) => cellsOf(column, row)),
    ]);
  }
}
