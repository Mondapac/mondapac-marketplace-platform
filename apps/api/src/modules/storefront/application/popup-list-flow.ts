import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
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
import { hasNoEnd, type PopupStatus } from '../domain/popups';
import { popupIdOf } from './popup-flow';
import type { PopupAttention } from './popup-flow';
import { adminOf } from './page-flow';
import { readPopupRows, type PopupRowView, type PopupWhere } from './popup-list-rows';
import type { StorefrontDependencies } from './storefront-dependencies';

// The admin popups list as a super list (john 15 Nov; PR 2 of the popup module): views by status
// with their counts, one search box, the format and ends filters, a sort, page numbers or Previous
// and Next, and an export. A Market holds at most MAX_POPUPS_LISTED popups (a window is at most 90
// days), so the rows are read once, ordered and cut in memory: the status of a row follows the
// window and the clock, so it is not a column to filter on. A read: nothing here changes a popup.

export const POPUP_VIEWS = [
  'all',
  'draft',
  'pending',
  'scheduled',
  'live',
  'paused',
  'ended',
  'archived',
  /** Popups that need a person beside their status (`attention` not empty; popup upgrade 1.4). */
  'attention',
] as const;
export type PopupView = (typeof POPUP_VIEWS)[number];

export const POPUP_SORTS = [
  'updated',
  'name',
  'starts',
  'ends',
  'priority',
  'status',
  'views',
] as const;
export type PopupSort = (typeof POPUP_SORTS)[number];

/** What a popup is, as people tell them apart: a sign-up form is a window with a kind of its own. */
export const POPUP_KINDS = ['modal', 'top-bar', 'sign-up'] as const;
const kindOf = (row: Pick<PopupRowView, 'format' | 'layout'>): (typeof POPUP_KINDS)[number] =>
  row.layout === 'sign-up' ? 'sign-up' : row.format;
export const POPUP_EXPORT_COLUMNS = [
  'where',
  'offer',
  'views',
  'rate',
  'attention',
  'priority',
  'updated',
  'draft',
] as const;
export type PopupExportColumn = (typeof POPUP_EXPORT_COLUMNS)[number];

export const POPUP_LIST_DEFAULT_PAGE_SIZE = 25;
export const POPUP_LIST_MAX_PAGE_SIZE = 100;
/** Chosen rows one export may name: the same cap as the selection of a page. */
export const POPUP_EXPORT_MAX_IDS = 200;
const TEXT_MAX = 120;

/** The order of the lifecycle: what needs a person first. */
const STATUS_RANK: Readonly<Record<PopupStatus, number>> = {
  pending: 0,
  draft: 1,
  live: 2,
  scheduled: 3,
  paused: 4,
  ended: 5,
  archived: 6,
};

export type PopupListFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly Field[] }
  | { readonly code: 'storefront.popup-not-found' }
  | { readonly code: 'batch.too-large'; readonly max: number; readonly total?: number };

interface Selector {
  readonly view: PopupView;
  readonly q: string | null;
  readonly kind: (typeof POPUP_KINDS)[number] | null;
  readonly endsFrom: Temporal.Instant | null;
  readonly endsTo: Temporal.Instant | null;
}

type Query = Readonly<Record<string, unknown>>;
type Field = { readonly path: string; readonly code: string };

const SELECTOR_KEYS = ['view', 'q', 'kind', 'endsFrom', 'endsTo'];
const LIST_KEYS = new Set([...SELECTOR_KEYS, 'sort', 'direction', 'page', 'pageSize', 'paging']);
const COUNT_KEYS = new Set(['kind', 'endsFrom', 'endsTo']);
const EXPORT_KEYS = new Set([...SELECTOR_KEYS, 'sort', 'direction', 'format', 'columns', 'ids']);

const absent = (value: unknown): boolean => value === undefined || value === null || value === '';

/** A closed query: only these keys, each once (a repeated key arrives as an array). */
function closedQuery(
  q: unknown,
  allowed: ReadonlySet<string>,
  fields: { path: string; code: string }[],
): q is Query {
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
export function readPopupSelector(q: Query, fields: { path: string; code: string }[]): Selector {
  let view: PopupView = 'all';
  if (!absent(q['view'])) {
    const found = POPUP_VIEWS.find((candidate) => candidate === q['view']);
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
    kind = POPUP_KINDS.find((candidate) => candidate === q['kind']) ?? null;
    if (kind === null) fields.push({ path: 'kind', code: 'value' });
  }
  const ends = parseNamedInstantRange(q, 'endsFrom', 'endsTo');
  if (!ends.ok) fields.push(...ends.error.fields);
  return {
    view,
    q: text,
    kind,
    endsFrom: ends.ok ? ends.value.from : null,
    endsTo: ends.ok ? ends.value.to : null,
  };
}

const matchesText = (row: PopupRowView, text: string | null): boolean =>
  text === null || row.internalName.toLowerCase().includes(text.toLowerCase());

/** The rows the filters (not the view) keep: the tab counts follow these. */
function filtered(rows: readonly PopupRowView[], s: Selector): PopupRowView[] {
  return rows.filter(
    (row) =>
      matchesText(row, s.q) &&
      (s.kind === null || kindOf(row) === s.kind) &&
      // A popup without an end ends on no day, so no span of days has it.
      ((s.endsFrom === null && s.endsTo === null) || !hasNoEnd(row.endsAt)) &&
      (s.endsFrom === null || Temporal.Instant.compare(row.endsAt, s.endsFrom) >= 0) &&
      (s.endsTo === null || Temporal.Instant.compare(row.endsAt, s.endsTo) < 0),
  );
}

function ordered(
  rows: readonly PopupRowView[],
  sort: PopupSort,
  direction: SortDirection,
): PopupRowView[] {
  const sign = direction === 'asc' ? 1 : -1;
  const key = (a: PopupRowView, b: PopupRowView): number => {
    switch (sort) {
      case 'name':
        return a.internalName.localeCompare(b.internalName, 'en', { sensitivity: 'base' });
      case 'starts':
        return Temporal.Instant.compare(a.startsAt, b.startsAt);
      case 'ends':
        return Temporal.Instant.compare(a.endsAt, b.endsAt);
      case 'priority':
        return a.priority - b.priority;
      case 'status':
        return STATUS_RANK[a.status] - STATUS_RANK[b.status];
      case 'views':
        return (a.views?.shown ?? 0) - (b.views?.shown ?? 0);
      case 'updated':
        return Temporal.Instant.compare(a.updatedAt, b.updatedAt);
    }
  };
  // Equal rows keep a stable order: the newest change, then the id.
  return [...rows].sort(
    (a, b) =>
      sign * key(a, b) ||
      Temporal.Instant.compare(b.updatedAt, a.updatedAt) ||
      a.id.localeCompare(b.id),
  );
}

/** Whether a row is in a view: all, its status, or Needs attention. */
const inView = (row: PopupRowView, view: PopupView): boolean =>
  view === 'all' || (view === 'attention' ? row.attention.length > 0 : row.status === view);

const defaultDirection = (sort: PopupSort): SortDirection =>
  sort === 'name' || sort === 'status' ? 'asc' : 'desc';

const rowsOf = async (
  deps: StorefrontDependencies,
  context: CallContext,
  want?: 'rows' | 'attention',
): Promise<readonly PopupRowView[]> =>
  (await readPopupRows(deps, context, want)).rows.map((row) => row.view);

export interface PopupListPage extends ListPage<PopupRowView> {
  readonly view: PopupView;
}

/** The popups of the Market: one view and page of them, in the list query contract. */
export async function listPopups(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<PopupListPage, PopupListFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const fields: { path: string; code: string }[] = [];
  const q = input?.query ?? {};
  if (!closedQuery(q, LIST_KEYS, fields)) return err({ code: 'validation.failed', fields });
  const selector = readPopupSelector(q, fields);
  const paged = parseListQuery(numbered(q), {
    sorts: POPUP_SORTS,
    defaultSort: 'updated',
    defaultDirection,
    defaultPageSize: POPUP_LIST_DEFAULT_PAGE_SIZE,
    maxPageSize: POPUP_LIST_MAX_PAGE_SIZE,
    maxPage: Math.ceil(MAX_PAGED_ROWS / POPUP_LIST_DEFAULT_PAGE_SIZE),
  });
  if (!paged.ok) fields.push(...paged.error.fields);
  if (fields.length > 0 || !paged.ok) return err({ code: 'validation.failed', fields });
  const matching = filtered(await rowsOf(deps, context), selector).filter((row) =>
    inView(row, selector.view),
  );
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

export type PopupCounts = Readonly<Record<PopupView, number>>;

/** How many popups each view holds under the same search and filters (the tabs' counts). */
export async function countPopups(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<PopupCounts, PopupListFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const fields: { path: string; code: string }[] = [];
  const q = input?.query ?? {};
  if (!closedQuery(q, new Set([...COUNT_KEYS, 'q']), fields)) {
    return err({ code: 'validation.failed', fields });
  }
  const selector = readPopupSelector(q, fields);
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  // The kind is in the content, which the short read has only of the popups that may need a person.
  const kept = filtered(
    await rowsOf(deps, context, selector.kind === null ? 'attention' : 'rows'),
    selector,
  );
  const counts = Object.fromEntries(POPUP_VIEWS.map((view) => [view, 0])) as Record<
    PopupView,
    number
  >;
  for (const row of kept) {
    counts.all += 1;
    counts[row.status] += 1;
    if (row.attention.length > 0) counts.attention += 1;
  }
  return ok(counts);
}

// --- the export ---------------------------------------------------------------------------------

const HEADERS: Readonly<Record<PopupExportColumn | 'base', readonly string[]>> = {
  base: ['Popup ID', 'Name', 'Format', 'Status', 'Starts (UTC)', 'Ends (UTC)'],
  where: ['Where'],
  offer: ['Offer'],
  views: ['Views, 7 days (approximate)'],
  rate: ['Click rate, 7 days (%)'],
  attention: ['Needs attention'],
  priority: ['Priority'],
  updated: ['Updated (UTC)'],
  draft: ['Has draft'],
};
const KIND_LABELS: Readonly<Record<(typeof POPUP_KINDS)[number], string>> = {
  modal: 'Modal',
  'top-bar': 'Top bar',
  'sign-up': 'Sign-up form',
};
const STATUS_LABELS: Readonly<Record<PopupStatus, string>> = {
  draft: 'Draft',
  pending: 'Waiting for approval',
  scheduled: 'Scheduled',
  live: 'Live',
  paused: 'Paused',
  ended: 'Ended',
  archived: 'Archived',
};

const UNKNOWN = 'Unknown';
const SCOPE_LABELS: Readonly<Record<PopupWhere['scope'], readonly [every: string, one: string]>> = {
  all: ['All allowed pages', 'All allowed pages'],
  home: ['Home', 'Home'],
  category: ['All categories', 'Category'],
  product: ['All products', 'Product'],
  seller: ['Seller store', 'Seller store'],
  landing: ['Landing page', 'Landing page'],
};
const ATTENTION_LABELS: Readonly<Record<PopupAttention, string>> = {
  'target-not-served': 'Partly or not shown on the site',
  'sign-up-off': 'Sign-up forms are off',
  'target-gone': 'A target is gone',
  'offer-missing': 'Offer is gone',
  'offer-ended': 'Offer ended',
  'offer-not-running': 'Offer not running',
  'sign-up-without-offer': 'Shown without its discount',
  'not-seen': 'Not seen for 7 days',
  'offer-extended': 'Offer extended',
  'ends-soon': 'Ends soon',
  'no-translation': 'No translation',
};

function whereText(page: PopupWhere): string {
  const [every, one] = SCOPE_LABELS[page.scope];
  if (page.scopeId === null) return every;
  if (page.state !== 'ok') return `${one}: ${page.state === 'gone' ? 'gone' : UNKNOWN}`;
  return `${one}: ${page.names.join(' > ')}${page.includeSubcategories ? ' (+ subcategories)' : ''}`;
}

function offerText(offer: NonNullable<PopupRowView['offer']>): string {
  if (offer.status === 'unavailable') return UNKNOWN;
  if (offer.status === 'missing') return 'Gone';
  return offer.offerText ?? offer.label ?? 'No offer now';
}

function cellOf(column: PopupExportColumn, row: PopupRowView): ExportCell {
  switch (column) {
    case 'where':
      return row.where === null ? UNKNOWN : row.where.map(whereText).join('; ');
    case 'offer':
      return row.offer === null ? '' : offerText(row.offer);
    case 'views':
      return row.views === null ? UNKNOWN : row.views.shown;
    case 'rate':
      if (row.views === null) return UNKNOWN;
      return row.views.shown === 0
        ? ''
        : Math.round((row.views.used / row.views.shown) * 1000) / 10;
    case 'attention':
      return row.attention.map((reason) => ATTENTION_LABELS[reason]).join('; ');
    case 'priority':
      return row.priority;
    case 'updated':
      return row.updatedAt.toString();
    case 'draft':
      return row.hasDraft ? 'Yes' : 'No';
  }
}

/**
 * The popups of the list as a CSV or XLSX file: the chosen `ids` (at most 200; an id that is not a
 * popup of the Market refuses the whole file as not found) or what the view, search and filters
 * match, in the list's sort. Names are written as text (the CSV writer guards formulas).
 */
export async function exportPopups(
  deps: StorefrontDependencies & { readonly sheetWriter: SheetWriter },
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<ExportFile, PopupListFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const fields: { path: string; code: string }[] = [];
  const q = input?.query ?? {};
  if (!closedQuery(q, EXPORT_KEYS, fields)) return err({ code: 'validation.failed', fields });
  const format = parseExportFormat(q['format']);
  if (!format.ok) return format;
  const columns = parseExportColumns(q['columns'], POPUP_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const all = await rowsOf(deps, context);

  let rows: PopupRowView[];
  if (!absent(q['ids'])) {
    const listed = parseExportIds(q['ids'] as string, POPUP_EXPORT_MAX_IDS, (part) =>
      popupIdOf(part.trim().toLowerCase()),
    );
    if (!listed.ok) return listed;
    const byId = new Map<string, PopupRowView>(all.map((row) => [row.id, row]));
    const picked = listed.value.map((id: Id<'StorefrontPopup'>) => byId.get(id));
    if (picked.some((row) => row === undefined)) return err({ code: 'storefront.popup-not-found' });
    rows = picked as PopupRowView[];
  } else {
    const selector = readPopupSelector(q, fields);
    const sort = POPUP_SORTS.find((candidate) => candidate === q['sort']) ?? 'updated';
    if (!absent(q['sort']) && q['sort'] !== sort) fields.push({ path: 'sort', code: 'value' });
    let direction = defaultDirection(sort);
    if (!absent(q['direction'])) {
      if (q['direction'] !== 'asc' && q['direction'] !== 'desc') {
        fields.push({ path: 'direction', code: 'value' });
      } else direction = q['direction'];
    }
    if (fields.length > 0) return err({ code: 'validation.failed', fields });
    rows = ordered(
      filtered(all, selector).filter((row) => inView(row, selector.view)),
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
      row.id,
      row.internalName,
      KIND_LABELS[kindOf(row)],
      STATUS_LABELS[row.status],
      row.startsAt.toString(),
      hasNoEnd(row.endsAt) ? 'No end date' : row.endsAt.toString(),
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
      baseName: 'popups',
      sheetName: 'Popups',
      day: deps.clock.now().toString().slice(0, 10),
      groups,
      sheetWriter: deps.sheetWriter,
    }),
  );
}
