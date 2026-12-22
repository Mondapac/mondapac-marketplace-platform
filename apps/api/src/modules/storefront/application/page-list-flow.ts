import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  MAX_PAGED_ROWS,
  listPage,
  parseListQuery,
  parseNamedInstantRange,
  type ListPage,
  type SortDirection,
} from '../../../platform/list-query';
import {
  buildExportFile,
  checkExportSize,
  parseExportColumns,
  parseExportFormat,
  parseExportIds,
  type ExportCell,
  type ExportFile,
  type SheetWriter,
} from '../../../platform/list-export';
import { NAVIGATION_KEY, TEMPLATES } from '../domain/templates';
import { adminOf, listPages, pageRefOf, type PageStatus, type PageSummaryView } from './page-flow';
import type { StorefrontDependencies } from './storefront-dependencies';

// The admin Pages list as a super list (page editor build, PR 3.2): views by status with their
// counts, one search box (title and address), the type, template, draft and last-change filters,
// a sort, page numbers or Previous and Next, and an export. A Market holds at most MAX_PAGES_LISTED
// pages, so the rows are read once (the same read as the plain list), ordered and cut in memory:
// the status of a row follows its window and the clock, so it is not a column to filter on. The
// navigation is edited on its own tab, so it is never a row. A read: nothing here changes a page.

export const PAGE_VIEWS = [
  'all',
  'draft',
  'scheduled',
  'published',
  'ended',
  'archived',
  'default',
] as const;
export type PageView = (typeof PAGE_VIEWS)[number];

export const PAGE_SORTS = ['updated', 'title', 'status', 'published', 'template', 'path'] as const;
export type PageSort = (typeof PAGE_SORTS)[number];

export const PAGE_KINDS = ['system', 'dynamic'] as const;
export const PAGE_DRAFT_FILTERS = ['yes', 'no'] as const;
export const PAGE_EXPORT_COLUMNS = ['template', 'updated', 'published', 'draft'] as const;
export type PageExportColumn = (typeof PAGE_EXPORT_COLUMNS)[number];

export const PAGE_LIST_DEFAULT_PAGE_SIZE = 25;
export const PAGE_LIST_MAX_PAGE_SIZE = 100;
/** Chosen rows one export may name: the same cap as the selection of a page. */
export const PAGE_EXPORT_MAX_IDS = 200;
const TEXT_MAX = 120;

/** What needs a person first: drafts, then what is live, then what waits, then what is over. */
const STATUS_RANK: Readonly<Record<PageStatus, number>> = {
  draft: 0,
  scheduled: 1,
  published: 2,
  ended: 3,
  archived: 4,
  default: 5,
};

type Field = { readonly path: string; readonly code: string };

export type PageListFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly Field[] }
  | { readonly code: 'storefront.page-not-found' }
  | { readonly code: 'batch.too-large'; readonly max: number; readonly total?: number };

interface Selector {
  readonly view: PageView;
  readonly q: string | null;
  readonly kind: (typeof PAGE_KINDS)[number] | null;
  readonly template: string | null;
  readonly draft: (typeof PAGE_DRAFT_FILTERS)[number] | null;
  readonly updatedFrom: Temporal.Instant | null;
  readonly updatedTo: Temporal.Instant | null;
}

type Query = Readonly<Record<string, unknown>>;

const SELECTOR_KEYS = ['view', 'q', 'kind', 'template', 'draft', 'updatedFrom', 'updatedTo'];
const LIST_KEYS = new Set([...SELECTOR_KEYS, 'sort', 'direction', 'page', 'pageSize', 'paging']);
const COUNT_KEYS = new Set(['q', 'kind', 'template', 'draft', 'updatedFrom', 'updatedTo']);
const EXPORT_KEYS = new Set([...SELECTOR_KEYS, 'sort', 'direction', 'format', 'columns', 'ids']);

const absent = (value: unknown): boolean => value === undefined || value === null || value === '';

/** A closed query: only these keys, each once (a repeated key arrives as an array). */
function closedQuery(q: unknown, allowed: ReadonlySet<string>, fields: Field[]): q is Query {
  if (typeof q !== 'object' || q === null || Array.isArray(q)) {
    fields.push({ path: 'query', code: 'type' });
    return false;
  }
  for (const key of Object.keys(q)
    .filter((candidate) => !allowed.has(candidate))
    .sort()
    .slice(0, 10)) {
    fields.push({
      path: Array.from(key).slice(0, 64).join('').replace(/\p{C}/gu, '�'),
      code: 'unknown-field',
    });
  }
  for (const [key, value] of Object.entries(q)) {
    // The page numbers may be numbers (a caller in code) or text (a query string).
    const numeric = (key === 'page' || key === 'pageSize') && typeof value === 'number';
    if (allowed.has(key) && typeof value !== 'string' && !numeric) {
      fields.push({ path: key, code: 'type' });
    }
  }
  return fields.length === 0;
}

/** The page numbers of a query string are text; the list contract reads whole numbers. */
function numbered(q: Query): Query {
  const out: Record<string, unknown> = { ...q };
  for (const key of ['page', 'pageSize']) {
    const value = out[key];
    if (typeof value === 'string') out[key] = /^\d{1,4}$/.test(value) ? Number(value) : -1;
  }
  return out;
}

/** The view, search and filters the list, its counts, its export and saved filters all share. */
export function readPageSelector(q: Query, fields: Field[]): Selector {
  let view: PageView = 'all';
  if (!absent(q['view'])) {
    const found = PAGE_VIEWS.find((candidate) => candidate === q['view']);
    if (found === undefined) fields.push({ path: 'view', code: 'value' });
    else view = found;
  }
  let text: string | null = null;
  if (!absent(q['q'])) {
    const trimmed = String(q['q']).trim();
    if ([...trimmed].length > TEXT_MAX) fields.push({ path: 'q', code: 'length' });
    else if (/\p{Cc}/u.test(trimmed)) fields.push({ path: 'q', code: 'format' });
    else text = trimmed === '' ? null : trimmed;
  }
  let kind: Selector['kind'] = null;
  if (!absent(q['kind'])) {
    kind = PAGE_KINDS.find((candidate) => candidate === q['kind']) ?? null;
    if (kind === null) fields.push({ path: 'kind', code: 'value' });
  }
  let template: string | null = null;
  if (!absent(q['template'])) {
    const key = String(q['template']);
    if (TEMPLATES.has(key)) template = key;
    else fields.push({ path: 'template', code: 'value' });
  }
  let draft: Selector['draft'] = null;
  if (!absent(q['draft'])) {
    draft = PAGE_DRAFT_FILTERS.find((candidate) => candidate === q['draft']) ?? null;
    if (draft === null) fields.push({ path: 'draft', code: 'value' });
  }
  const updated = parseNamedInstantRange(q, 'updatedFrom', 'updatedTo');
  if (!updated.ok) fields.push(...updated.error.fields);
  return {
    view,
    q: text,
    kind,
    template,
    draft,
    updatedFrom: updated.ok ? updated.value.from : null,
    updatedTo: updated.ok ? updated.value.to : null,
  };
}

/** The navigation is edited on its own tab, so it is not a row of the list. */
const listed = (row: PageSummaryView): boolean =>
  row.editLevel !== 'navigation' && row.systemKey !== NAVIGATION_KEY;

const matchesText = (row: PageSummaryView, text: string | null): boolean => {
  if (text === null) return true;
  const needle = text.toLowerCase();
  return `${row.title} ${row.path}`.toLowerCase().includes(needle);
};

/** The rows the filters (not the view) keep: the tab counts follow these. */
function filtered(rows: readonly PageSummaryView[], s: Selector): PageSummaryView[] {
  return rows.filter(
    (row) =>
      matchesText(row, s.q) &&
      (s.kind === null || row.kind === s.kind) &&
      (s.template === null || row.templateKey === s.template) &&
      (s.draft === null || row.hasDraft === (s.draft === 'yes')) &&
      (s.updatedFrom === null ||
        (row.updatedAt !== null && Temporal.Instant.compare(row.updatedAt, s.updatedFrom) >= 0)) &&
      (s.updatedTo === null ||
        (row.updatedAt !== null && Temporal.Instant.compare(row.updatedAt, s.updatedTo) < 0)),
  );
}

const inView = (row: PageSummaryView, view: PageView): boolean =>
  view === 'all' || row.status === view;

/** An instant that is null (never changed, never published) sorts after every real one. */
function compareInstant(a: Temporal.Instant | null, b: Temporal.Instant | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return Temporal.Instant.compare(a, b);
}

function ordered(
  rows: readonly PageSummaryView[],
  sort: PageSort,
  direction: SortDirection,
): PageSummaryView[] {
  const sign = direction === 'asc' ? 1 : -1;
  const text = (a: string, b: string): number => a.localeCompare(b, 'en', { sensitivity: 'base' });
  const key = (a: PageSummaryView, b: PageSummaryView): number => {
    switch (sort) {
      case 'title':
        return text(a.title, b.title);
      case 'path':
        return text(a.path, b.path);
      case 'template':
        return text(a.templateKey, b.templateKey);
      case 'status':
        return STATUS_RANK[a.status] - STATUS_RANK[b.status];
      case 'published': {
        // Null last in either direction: a never-published page is never "newest".
        const none = (a.publishedAt === null ? 1 : 0) - (b.publishedAt === null ? 1 : 0);
        return none !== 0 ? none * sign : compareInstant(a.publishedAt, b.publishedAt);
      }
      case 'updated': {
        const none = (a.updatedAt === null ? 1 : 0) - (b.updatedAt === null ? 1 : 0);
        return none !== 0 ? none * sign : compareInstant(a.updatedAt, b.updatedAt);
      }
    }
  };
  // Equal rows keep a stable order: the title, then the address.
  return [...rows].sort(
    (a, b) => sign * key(a, b) || text(a.title, b.title) || text(a.path, b.path),
  );
}

const defaultDirection = (sort: PageSort): SortDirection =>
  sort === 'title' || sort === 'path' || sort === 'template' || sort === 'status' ? 'asc' : 'desc';

async function readAll(
  deps: StorefrontDependencies,
  context: CallContext,
): Promise<Result<PageSummaryView[], PageListFailure>> {
  const read = await listPages(deps, context);
  if (!read.ok) return err({ code: 'access.denied' });
  return ok(read.value.filter(listed));
}

/** The key a row is picked by: its id, or the key of a system page that was never changed. */
export const pageRowRef = (row: PageSummaryView): string => row.id ?? row.systemKey ?? row.path;

export interface PageListPage extends ListPage<PageSummaryView> {
  readonly view: PageView;
}

/** The pages of the Market: one view and page of them, in the list query contract. */
export async function listPageRows(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<PageListPage, PageListFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const fields: Field[] = [];
  const q = input?.query ?? {};
  if (!closedQuery(q, LIST_KEYS, fields)) return err({ code: 'validation.failed', fields });
  const selector = readPageSelector(q, fields);
  const paged = parseListQuery(numbered(q), {
    sorts: PAGE_SORTS,
    defaultSort: 'updated',
    defaultDirection,
    defaultPageSize: PAGE_LIST_DEFAULT_PAGE_SIZE,
    maxPageSize: PAGE_LIST_MAX_PAGE_SIZE,
    maxPage: Math.ceil(MAX_PAGED_ROWS / PAGE_LIST_DEFAULT_PAGE_SIZE),
  });
  if (!paged.ok) fields.push(...paged.error.fields);
  if (fields.length > 0 || !paged.ok) return err({ code: 'validation.failed', fields });
  const read = await readAll(deps, context);
  if (!read.ok) return read;
  const matching = filtered(read.value, selector).filter((row) => inView(row, selector.view));
  const sorted = ordered(matching, paged.value.sort, paged.value.direction);
  const offset = (paged.value.page - 1) * paged.value.pageSize;
  const window = sorted.slice(offset, offset + paged.value.pageSize + 1);
  const total = paged.value.paging === 'pages' ? sorted.length : null;
  return ok({
    ...listPage(
      paged.value.paging === 'pages' ? window.slice(0, paged.value.pageSize) : window,
      paged.value,
      total,
    ),
    view: selector.view,
  });
}

export type PageCounts = Readonly<Record<PageView, number>>;

/** How many pages each view holds under the same search and filters (the tabs' counts). */
export async function countPageRows(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<PageCounts, PageListFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const fields: Field[] = [];
  const q = input?.query ?? {};
  if (!closedQuery(q, COUNT_KEYS, fields)) return err({ code: 'validation.failed', fields });
  const selector = readPageSelector(q, fields);
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  const read = await readAll(deps, context);
  if (!read.ok) return read;
  const counts = Object.fromEntries(PAGE_VIEWS.map((view) => [view, 0])) as Record<
    PageView,
    number
  >;
  for (const row of filtered(read.value, selector)) {
    counts.all += 1;
    counts[row.status] += 1;
  }
  return ok(counts);
}

// --- the export ---------------------------------------------------------------------------------

const HEADERS: Readonly<Record<PageExportColumn | 'base', readonly string[]>> = {
  base: ['Page', 'Title', 'Address', 'Type', 'Status'],
  template: ['Template'],
  updated: ['Updated (UTC)'],
  published: ['Published (UTC)'],
  draft: ['Has draft'],
};
const KIND_LABELS: Readonly<Record<string, string>> = {
  system: 'Site page',
  dynamic: 'Landing page',
};
const STATUS_LABELS: Readonly<Record<PageStatus, string>> = {
  default: 'Never edited',
  draft: 'Draft',
  scheduled: 'Scheduled',
  published: 'Published',
  ended: 'Ended',
  archived: 'Archived',
};

function cellOf(column: PageExportColumn, row: PageSummaryView): ExportCell {
  switch (column) {
    case 'template':
      return row.templateKey;
    case 'updated':
      return row.updatedAt === null ? '' : row.updatedAt.toString();
    case 'published':
      return row.publishedAt === null ? '' : row.publishedAt.toString();
    case 'draft':
      return row.hasDraft ? 'Yes' : 'No';
  }
}

/**
 * The pages of the list as a CSV or XLSX file: the chosen `ids` (at most 200, each a page id or
 * the key of a system page; one that is not a page of the list refuses the whole file as not
 * found) or what the view, search and filters match, in the list's sort. Titles are written as
 * text (the CSV writer guards formulas).
 */
export async function exportPageRows(
  deps: StorefrontDependencies & { readonly sheetWriter: SheetWriter },
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<ExportFile, PageListFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const fields: Field[] = [];
  const q = input?.query ?? {};
  if (!closedQuery(q, EXPORT_KEYS, fields)) return err({ code: 'validation.failed', fields });
  const format = parseExportFormat(q['format']);
  if (!format.ok) return format;
  const columns = parseExportColumns(q['columns'], PAGE_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const read = await readAll(deps, context);
  if (!read.ok) return read;

  let rows: PageSummaryView[];
  if (!absent(q['ids'])) {
    const listedIds = parseExportIds(q['ids'] as string, PAGE_EXPORT_MAX_IDS, (part) => {
      const value = part.trim().toLowerCase();
      return pageRefOf(value) === null ? null : value;
    });
    if (!listedIds.ok) return listedIds;
    // A page is named by its id, or by the key of a system page (changed or not).
    const byRef = new Map<string, PageSummaryView>();
    for (const row of read.value) {
      byRef.set(pageRowRef(row).toLowerCase(), row);
      if (row.systemKey !== null) byRef.set(row.systemKey, row);
    }
    const picked = listedIds.value.map((ref) => byRef.get(ref));
    if (picked.some((row) => row === undefined)) return err({ code: 'storefront.page-not-found' });
    rows = picked as PageSummaryView[];
  } else {
    const selector = readPageSelector(q, fields);
    const sort = PAGE_SORTS.find((candidate) => candidate === q['sort']) ?? 'updated';
    if (!absent(q['sort']) && q['sort'] !== sort) fields.push({ path: 'sort', code: 'value' });
    let direction = defaultDirection(sort);
    if (!absent(q['direction'])) {
      if (q['direction'] !== 'asc' && q['direction'] !== 'desc') {
        fields.push({ path: 'direction', code: 'value' });
      } else direction = q['direction'];
    }
    if (fields.length > 0) return err({ code: 'validation.failed', fields });
    rows = ordered(
      filtered(read.value, selector).filter((row) => inView(row, selector.view)),
      sort,
      direction,
    );
    const size = checkExportSize(rows.length);
    if (!size.ok) return size;
  }

  const optional = columns.value;
  // The rows are all in memory: two groups, the header and the rows, handed out one by one.
  const batches: (readonly (readonly ExportCell[])[])[] = [
    [[...HEADERS.base, ...optional.flatMap((column) => HEADERS[column])]],
    rows.map((row) => [
      pageRowRef(row),
      row.title,
      row.path,
      KIND_LABELS[row.kind] ?? row.kind,
      STATUS_LABELS[row.status],
      ...optional.map((column) => cellOf(column, row)),
    ]),
  ];
  const groups: AsyncIterable<readonly (readonly ExportCell[])[]> = {
    [Symbol.asyncIterator]() {
      let next = 0;
      return {
        next: () =>
          Promise.resolve(
            next < batches.length
              ? { done: false as const, value: batches[next++]! }
              : { done: true as const, value: undefined },
          ),
      };
    },
  };
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'pages',
      sheetName: 'Pages',
      day: deps.clock.now().toString().slice(0, 10),
      groups,
      sheetWriter: deps.sheetWriter,
    }),
  );
}
