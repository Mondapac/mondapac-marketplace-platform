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
import { readContent, type PopupContent, type PopupStatus } from '../domain/popups';
import { MAX_POPUPS_LISTED, popupIdOf, summaryOf } from './popup-flow';
import type { PopupSummaryView } from './popup-flow';
import { adminOf } from './page-flow';
import { popupOfferAnswers, withOfferAttention, type LiveOffer } from './popup-offer-flow';
import { untranslatedPopups, withTranslationAttention } from './popup-translation-flow';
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

export const POPUP_SORTS = ['updated', 'name', 'starts', 'ends', 'priority', 'status'] as const;
export type PopupSort = (typeof POPUP_SORTS)[number];

export const POPUP_KINDS = ['modal', 'top-bar'] as const;
export const POPUP_EXPORT_COLUMNS = ['priority', 'updated', 'draft'] as const;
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

const matchesText = (row: PopupSummaryView, text: string | null): boolean =>
  text === null || row.internalName.toLowerCase().includes(text.toLowerCase());

/** The rows the filters (not the view) keep: the tab counts follow these. */
function filtered(rows: readonly PopupSummaryView[], s: Selector): PopupSummaryView[] {
  return rows.filter(
    (row) =>
      matchesText(row, s.q) &&
      (s.kind === null || row.format === s.kind) &&
      (s.endsFrom === null || Temporal.Instant.compare(row.endsAt, s.endsFrom) >= 0) &&
      (s.endsTo === null || Temporal.Instant.compare(row.endsAt, s.endsTo) < 0),
  );
}

function ordered(
  rows: readonly PopupSummaryView[],
  sort: PopupSort,
  direction: SortDirection,
): PopupSummaryView[] {
  const sign = direction === 'asc' ? 1 : -1;
  const key = (a: PopupSummaryView, b: PopupSummaryView): number => {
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
const inView = (row: PopupSummaryView, view: PopupView): boolean =>
  view === 'all' || (view === 'attention' ? row.attention.length > 0 : row.status === view);

const defaultDirection = (sort: PopupSort): SortDirection =>
  sort === 'name' || sort === 'status' ? 'asc' : 'desc';

async function readAll(
  deps: StorefrontDependencies,
  context: CallContext,
): Promise<Result<PopupSummaryView[], PopupListFailure>> {
  const now = deps.clock.now();
  interface Row {
    readonly summary: PopupSummaryView;
    readonly live: LiveOffer | null;
    /** The words buyers read; null when no buyer sees the popup any more. */
    readonly content: PopupContent | null;
  }
  const read = await deps.unitOfWork.run<Row[], PopupListFailure>(
    context.market,
    async () => {
      const popups = await deps.popups.listPopups(context.market, MAX_POPUPS_LISTED);
      // The live versions in one read: their targeting says whether a row needs attention. An
      // archived popup or one whose window is over never needs it, so its version is not read.
      const liveIds = popups.flatMap((popup) =>
        popup.liveVersionId === null ||
        popup.state === 'archived' ||
        Temporal.Instant.compare(now, popup.endsAt) >= 0
          ? []
          : [popup.liveVersionId],
      );
      const lives = new Map(
        (liveIds.length === 0 ? [] : await deps.popups.versionsByIds(context.market, liveIds)).map(
          (version) => [version.id as string, version],
        ),
      );
      return ok(
        popups.map((popup) => {
          const live =
            popup.liveVersionId === null ? null : (lives.get(popup.liveVersionId) ?? null);
          const content = live === null ? null : readContent(live.content);
          const offer = content?.offer ?? null;
          return {
            summary: summaryOf(popup, now, live),
            live: live === null || offer === null ? null : { ...live, offer },
            content,
          };
        }),
      );
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  // The offers and the translations of all live versions, one read each, after the unit: their
  // owners open their own.
  const [answers, untranslated] = await Promise.all([
    popupOfferAnswers(
      deps,
      context,
      read.value.map((row) => row.live?.offer ?? null),
    ),
    untranslatedPopups(
      deps,
      context,
      read.value.flatMap(({ summary, content }) =>
        content === null ? [] : [{ id: summary.id, content }],
      ),
    ),
  ]);
  return ok(
    read.value.map((row) =>
      withTranslationAttention(
        withOfferAttention(row.summary, row.live, answers, now),
        untranslated,
      ),
    ),
  );
}

export interface PopupListPage extends ListPage<PopupSummaryView> {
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
  const read = await readAll(deps, context);
  if (!read.ok) return read;
  const kept = filtered(read.value, selector);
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
  priority: ['Priority'],
  updated: ['Updated (UTC)'],
  draft: ['Has draft'],
};
const FORMAT_LABELS: Readonly<Record<string, string>> = { modal: 'Modal', 'top-bar': 'Top bar' };
const STATUS_LABELS: Readonly<Record<PopupStatus, string>> = {
  draft: 'Draft',
  pending: 'Waiting for approval',
  scheduled: 'Scheduled',
  live: 'Live',
  paused: 'Paused',
  ended: 'Ended',
  archived: 'Archived',
};

function cellOf(column: PopupExportColumn, row: PopupSummaryView): ExportCell {
  switch (column) {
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
  const read = await readAll(deps, context);
  if (!read.ok) return read;

  let rows: PopupSummaryView[];
  if (!absent(q['ids'])) {
    const listed = parseExportIds(q['ids'] as string, POPUP_EXPORT_MAX_IDS, (part) =>
      popupIdOf(part.trim().toLowerCase()),
    );
    if (!listed.ok) return listed;
    const byId = new Map<string, PopupSummaryView>(read.value.map((row) => [row.id, row]));
    const picked = listed.value.map((id: Id<'StorefrontPopup'>) => byId.get(id));
    if (picked.some((row) => row === undefined)) return err({ code: 'storefront.popup-not-found' });
    rows = picked as PopupSummaryView[];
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
      row.id,
      row.internalName,
      FORMAT_LABELS[row.format] ?? row.format,
      STATUS_LABELS[row.status],
      row.startsAt.toString(),
      row.endsAt.toString(),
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
