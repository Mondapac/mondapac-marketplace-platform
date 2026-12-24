import { err, minorUnitExponent, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  buildExportFile,
  checkExportSize,
  parseExportColumns,
  parseExportFormat,
  parseExportIds,
  type ExportCell,
  type ExportFile,
} from '../../../platform/list-export';
import {
  MAX_PAGED_ROWS,
  listPage,
  parseListQuery,
  type ListPage,
  type SortDirection,
} from '../../../platform/list-query';
import {
  CAMPAIGN_GOALS,
  CAMPAIGN_KINDS,
  campaignStateOf,
  type CampaignGoal,
  type CampaignKind,
  type CampaignRecord,
  type CampaignState,
  type FieldIssue,
} from '../domain/campaign';
import type { Occasion } from '../domain/occasion';
import type { MarketingFailure } from './failures';
import type { MarketingDependencies } from './marketing-dependencies';
import {
  CAMPAIGN_SORTS,
  type CampaignCriteria,
  type CampaignRow,
  type CampaignSort,
} from './ports/campaign.repository';
import { invalid, opened } from './shared';

// The admin Campaigns list as a super list (marketing plan PR 4.1): tabs with counts, a search,
// filters, a sort, page numbers or Previous and Next, and a CSV or XLSX file. Only reads.

export const CAMPAIGN_LIST_VIEWS = ['all', 'draft', 'scheduled', 'running', 'ended'] as const;
export type CampaignListView = (typeof CAMPAIGN_LIST_VIEWS)[number];

const STATE: Readonly<Record<CampaignListView, CampaignState | null>> = {
  all: null,
  draft: 'DRAFT',
  scheduled: 'SCHEDULED',
  running: 'RUNNING',
  ended: 'ENDED',
};

export const CAMPAIGN_EXPORT_COLUMNS = [
  'goal',
  'kind',
  'occasion',
  'status',
  'runs',
  'budget',
  'spent',
  'offers',
  'created',
] as const;
export type CampaignExportColumn = (typeof CAMPAIGN_EXPORT_COLUMNS)[number];

export const CAMPAIGN_LIST_PAGE_SIZE = 25;
export const CAMPAIGN_LIST_MAX_PAGE_SIZE = 100;
/** Chosen rows one export may name: the same cap as the selection of a page. */
export const CAMPAIGN_EXPORT_MAX_IDS = 200;
const EXPORT_BATCH = 500;
const TEXT_MAX = 100;

type Query = Readonly<Record<string, unknown>>;

export interface CampaignSelector {
  readonly view: CampaignListView;
  readonly q: string | null;
  readonly goals: readonly CampaignGoal[];
  readonly kinds: readonly CampaignKind[];
  readonly occasion: string | null;
}

/** The filter keys of the list; a saved filter holds these and nothing else. */
export const CAMPAIGN_FILTER_KEYS = ['goal', 'kind', 'occasion'] as const;
const COUNT_KEYS: readonly string[] = ['q', ...CAMPAIGN_FILTER_KEYS];
const SELECTOR_KEYS: readonly string[] = ['view', ...COUNT_KEYS];
const LIST_KEYS = [...SELECTOR_KEYS, 'sort', 'direction', 'page', 'pageSize', 'paging'];
const EXPORT_KEYS = [...SELECTOR_KEYS, 'sort', 'direction', 'format', 'columns', 'ids'];

const absent = (value: unknown): boolean => value === undefined || value === null || value === '';

/** A closed query: only these keys, each once (a repeated key arrives as an array). */
function closedQuery(query: unknown, allowed: readonly string[], fields: FieldIssue[]): Query {
  if (query === undefined) return {};
  if (typeof query !== 'object' || query === null || Array.isArray(query)) {
    fields.push({ path: 'query', code: 'type' });
    return {};
  }
  for (const [key, value] of Object.entries(query).slice(0, 50)) {
    if (!allowed.includes(key)) {
      const path = Array.from(key).slice(0, 64).join('').replace(/\p{C}/gu, '�');
      fields.push({ path, code: 'unknown-field' });
    } else if (typeof value !== 'string') {
      fields.push({ path: key, code: 'type' });
    }
  }
  return query as Query;
}

/** The page numbers of a query string are text; the list contract reads whole numbers. */
function numbered(query: Query): Query {
  const out: Record<string, unknown> = { ...query };
  for (const key of ['page', 'pageSize']) {
    const value = out[key];
    if (typeof value === 'string' && value !== '') {
      out[key] = /^\d{1,4}$/.test(value) ? Number(value) : -1;
    }
  }
  return out;
}

/** A comma-separated list of codes, each once; one unknown code refuses the field. */
function manyOf<T extends string>(
  query: Query,
  key: string,
  allowed: readonly T[],
  fields: FieldIssue[],
): readonly T[] {
  if (absent(query[key])) return [];
  const parts = new Set(String(query[key]).split(','));
  const found = allowed.filter((one) => parts.has(one));
  if (found.length !== parts.size) fields.push({ path: key, code: 'value' });
  return found;
}

/** The tab, search and filters the list, its counts, its file and its saved filters all share. */
export function readCampaignSelector(query: Query, fields: FieldIssue[]): CampaignSelector {
  let q: string | null = null;
  if (!absent(query['q'])) {
    const text = String(query['q']).trim();
    if (Array.from(text).length > TEXT_MAX) fields.push({ path: 'q', code: 'length' });
    else if (/\p{Cc}/u.test(text)) fields.push({ path: 'q', code: 'format' });
    else q = text === '' ? null : text;
  }
  const view = CAMPAIGN_LIST_VIEWS.find((one) => one === query['view']);
  if (view === undefined && !absent(query['view'])) fields.push({ path: 'view', code: 'value' });
  // Any occasion key: a saved filter outlives a template that left Market config.
  let occasion: string | null = null;
  if (!absent(query['occasion'])) {
    const key = String(query['occasion']);
    if (/^[a-z][a-z0-9-]{0,39}$/.test(key)) occasion = key;
    else fields.push({ path: 'occasion', code: 'value' });
  }
  return {
    view: view ?? 'all',
    q,
    goals: manyOf(query, 'goal', CAMPAIGN_GOALS, fields),
    kinds: manyOf(query, 'kind', CAMPAIGN_KINDS, fields),
    occasion,
  };
}

const defaultDirection = (sort: CampaignSort): SortDirection =>
  sort === 'name' || sort === 'ends' ? 'asc' : 'desc';

const criteriaOf = (selector: CampaignSelector): CampaignCriteria => ({
  text: selector.q,
  state: STATE[selector.view],
  goals: selector.goals,
  kinds: selector.kinds,
  occasionKey: selector.occasion,
  onlyIds: null,
});

export interface CampaignListRow {
  readonly campaign: CampaignRecord;
  readonly state: CampaignState;
  /** Null: no occasion, or its template left Market config. */
  readonly occasionName: string | null;
  readonly promotionCount: number;
}

export interface CampaignListPage extends ListPage<CampaignListRow> {
  readonly view: CampaignListView;
}

const rowsOf = (
  rows: readonly CampaignRow[],
  occasions: readonly Occasion[],
  now: Temporal.Instant,
): CampaignListRow[] =>
  rows.map(({ campaign, promotionCount }) => ({
    campaign,
    state: campaignStateOf(campaign, now),
    occasionName: occasions.find((one) => one.key === campaign.occasion?.key)?.name ?? null,
    promotionCount,
  }));

/** One tab and page of the campaigns of the Market, in the list query contract. */
export async function listCampaignPage(
  deps: MarketingDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<CampaignListPage, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const fields: FieldIssue[] = [];
  const query = closedQuery(input.query, LIST_KEYS, fields);
  if (fields.length > 0) return invalid(fields);
  const selector = readCampaignSelector(query, fields);
  const paged = parseListQuery(numbered(query), {
    sorts: CAMPAIGN_SORTS,
    defaultSort: 'starts',
    defaultDirection,
    defaultPageSize: CAMPAIGN_LIST_PAGE_SIZE,
    maxPageSize: CAMPAIGN_LIST_MAX_PAGE_SIZE,
    maxPage: Math.ceil(MAX_PAGED_ROWS / CAMPAIGN_LIST_PAGE_SIZE),
  });
  if (!paged.ok) return invalid([...fields, ...paged.error.fields]);
  if (fields.length > 0) return invalid(fields);
  const { sort, direction, page, pageSize, paging } = paged.value;
  return deps.unitOfWork.run<CampaignListPage, MarketingFailure>(
    context.market,
    async () => {
      const now = deps.clock.now();
      const window = {
        sort,
        descending: direction === 'desc',
        offset: (page - 1) * pageSize,
        // One more row than the page tells Previous and Next whether there is a next one.
        limit: paging === 'pages' ? pageSize : pageSize + 1,
      };
      const found = await deps.campaigns.search(context.market, criteriaOf(selector), window, now);
      const rows = rowsOf(found.rows, open.value.settings.occasions, now);
      return ok({
        ...listPage(rows, paged.value, paging === 'pages' ? found.total : null),
        view: selector.view,
      });
    },
    { readOnly: true },
  );
}

export type CampaignListCounts = Readonly<Record<CampaignListView, number>>;

/** How many campaigns each tab holds under the same search and filters. */
export async function countCampaignList(
  deps: MarketingDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<CampaignListCounts, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const fields: FieldIssue[] = [];
  const query = closedQuery(input.query, COUNT_KEYS, fields);
  if (fields.length > 0) return invalid(fields);
  const selector = readCampaignSelector(query, fields);
  if (fields.length > 0) return invalid(fields);
  return deps.unitOfWork.run<CampaignListCounts, MarketingFailure>(
    context.market,
    async () => {
      const counted = await deps.campaigns.countByState(
        context.market,
        criteriaOf(selector),
        deps.clock.now(),
      );
      return ok({
        all: counted.ALL,
        draft: counted.DRAFT,
        scheduled: counted.SCHEDULED,
        running: counted.RUNNING,
        ended: counted.ENDED,
      });
    },
    { readOnly: true },
  );
}

// --- the file -----------------------------------------------------------------------------------

const HEADERS: Readonly<Record<CampaignExportColumn, readonly string[]>> = {
  goal: ['Goal'],
  kind: ['Kind'],
  occasion: ['Occasion', 'Occasion year'],
  status: ['Status'],
  runs: ['Starts (UTC)', 'Ends (UTC)'],
  budget: ['Budget', 'Currency'],
  spent: ['Spent', 'Spent currency'],
  offers: ['Offers'],
  created: ['Created (UTC)'],
};
const GOAL_LABELS: Readonly<Record<CampaignGoal, string>> = {
  NEW_BUYERS: 'New buyers',
  REPEAT_ORDERS: 'More repeat orders',
  BIGGER_BASKET: 'Bigger baskets',
  NEW_SELLERS: 'New sellers',
  CATEGORY_SALES: 'Sales of a category',
};
const KIND_LABELS: Readonly<Record<CampaignKind, string>> = {
  PLATFORM: 'Platform',
  CO_FUNDED: 'Shared with sellers',
  LOCAL: 'Local',
};
const STATE_LABELS: Readonly<Record<CampaignState, string>> = {
  DRAFT: 'Draft',
  SCHEDULED: 'Scheduled',
  RUNNING: 'Running',
  ENDED: 'Ended',
};

/** An amount as a plain decimal text in its currency's digits (1050 AUD is `10.50`). */
function amountText(amount: bigint, currency: string): string {
  const exponent = minorUnitExponent(currency);
  const digits = amount.toString().padStart(exponent + 1, '0');
  return exponent === 0 ? digits : `${digits.slice(0, -exponent)}.${digits.slice(-exponent)}`;
}

function cellsOf(column: CampaignExportColumn, row: CampaignListRow): readonly ExportCell[] {
  const { campaign } = row;
  switch (column) {
    case 'goal':
      return [GOAL_LABELS[campaign.goal]];
    case 'kind':
      return [KIND_LABELS[campaign.kind]];
    case 'occasion':
      return [row.occasionName ?? campaign.occasion?.key ?? null, campaign.occasion?.year ?? null];
    case 'status':
      return [STATE_LABELS[row.state]];
    case 'runs':
      return [campaign.startsAt.toString(), campaign.endsAt.toString()];
    case 'budget':
      return campaign.budgetMinor === null
        ? ['No total limit', null]
        : [amountText(campaign.budgetMinor, campaign.currency), campaign.currency];
    case 'spent':
      return [amountText(campaign.spend.minor, campaign.currency), campaign.currency];
    case 'offers':
      return [row.promotionCount];
    case 'created':
      return [campaign.createdAt.toString()];
  }
}

async function* inBatches(
  header: readonly ExportCell[],
  rows: readonly (readonly ExportCell[])[],
): AsyncGenerator<readonly (readonly ExportCell[])[]> {
  yield await Promise.resolve([header]);
  for (let at = 0; at < rows.length; at += EXPORT_BATCH) yield rows.slice(at, at + EXPORT_BATCH);
}

/**
 * The campaigns of the list as a CSV or XLSX file: the chosen `ids` (at most 200; an id that is not
 * a campaign of the Market refuses the whole file as not found) or what the tab, search and filters
 * match, in the list's sort.
 */
export async function exportCampaignList(
  deps: MarketingDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<ExportFile, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const fields: FieldIssue[] = [];
  const query = closedQuery(input.query, EXPORT_KEYS, fields);
  if (fields.length > 0) return invalid(fields);
  const format = parseExportFormat(query['format']);
  if (!format.ok) return format;
  const columns = parseExportColumns(query['columns'], CAMPAIGN_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const selector = readCampaignSelector(query, fields);
  const paged = parseListQuery(
    { sort: query['sort'], direction: query['direction'] },
    {
      sorts: CAMPAIGN_SORTS,
      defaultSort: 'starts',
      defaultDirection,
      defaultPageSize: CAMPAIGN_LIST_PAGE_SIZE,
      maxPageSize: CAMPAIGN_LIST_MAX_PAGE_SIZE,
      maxPage: 1,
    },
  );
  if (!paged.ok) return invalid([...fields, ...paged.error.fields]);
  if (fields.length > 0) return invalid(fields);
  let chosen: readonly Id<'Campaign'>[] | null = null;
  if (!absent(query['ids'])) {
    const listed = parseExportIds(String(query['ids']), CAMPAIGN_EXPORT_MAX_IDS, (part) => {
      const id = parseId<'Campaign'>(part.trim().toLowerCase());
      return id.ok ? id.value : null;
    });
    if (!listed.ok) return listed;
    chosen = listed.value;
  }
  const criteria: CampaignCriteria =
    chosen === null
      ? criteriaOf(selector)
      : { ...criteriaOf(readCampaignSelector({}, [])), onlyIds: chosen };

  const now = deps.clock.now();
  const read = await deps.unitOfWork.run<readonly CampaignRow[], MarketingFailure>(
    context.market,
    async () => {
      const rows: CampaignRow[] = [];
      for (let offset = 0; ; offset += EXPORT_BATCH) {
        const window = {
          sort: paged.value.sort,
          descending: paged.value.direction === 'desc',
          offset,
          limit: EXPORT_BATCH,
        };
        const page = await deps.campaigns.search(context.market, criteria, window, now);
        if (offset === 0) {
          const size = checkExportSize(page.total, page.total);
          if (!size.ok) return size;
          if (chosen !== null && page.total !== chosen.length) {
            return err({ code: 'marketing.not-found' });
          }
        }
        rows.push(...page.rows);
        if (page.rows.length < EXPORT_BATCH) return ok(rows);
      }
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const header = ['Campaign ID', 'Name', ...columns.value.flatMap((column) => HEADERS[column])];
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'campaigns',
      sheetName: 'Campaigns',
      day: now.toString().slice(0, 10),
      groups: inBatches(
        header,
        rowsOf(read.value, open.value.settings.occasions, now).map((row) => [
          row.campaign.id,
          row.campaign.name,
          ...columns.value.flatMap((column) => cellsOf(column, row)),
        ]),
      ),
      sheetWriter: deps.sheetWriter,
    }),
  );
}
