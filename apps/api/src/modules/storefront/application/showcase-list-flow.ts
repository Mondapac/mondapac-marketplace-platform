import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  MAX_PAGED_ROWS,
  listPage,
  parseListQuery,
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
import {
  SHOWCASE_CONTENTS,
  SHOWCASE_LAYOUTS,
  type ShowcaseLayout,
  type ShowcaseStatus,
  type SourceKind,
} from '../domain/showcases';
import { adminOf } from './page-flow';
import type { ShowcaseHiddenReason, ShowcaseShown } from './ports/showcase.repository';
import {
  MAX_SHOWCASES_LISTED,
  showcaseIdOf,
  summaryOf,
  type ShowcaseSummaryView,
} from './showcase-flow';
import type { StorefrontDependencies } from './storefront-dependencies';

// The admin showcases list (CMS › Showcases, design v5 sample 1): views by status with their
// counts, one search box, the content, layout and "used" filters, a sort and page numbers. The
// super list's column picker and bulk actions live in the admin page; saved filters and the export are served here. A
// Market holds a library of at most MAX_SHOWCASES_LISTED showcases, read once and cut in memory:
// the status of a row follows the window and the clock, so it is not a column to filter on. The
// "Needs attention" view (phase 1 PR 3) holds a live showcase that search's 15-minute health job
// found hidden or on its fallback, and a live or scheduled one that ends within 3 days; it is not a
// status, so a row is counted in it and in its status view. A read: nothing changes here.

export const SHOWCASE_VIEWS = [
  'all',
  'draft',
  'scheduled',
  'live',
  'paused',
  'ended',
  'archived',
  'needs-attention',
] as const;
export type ShowcaseView = (typeof SHOWCASE_VIEWS)[number];

export const SHOWCASE_SORTS = ['updated', 'name', 'status', 'starts', 'ends'] as const;
export type ShowcaseSort = (typeof SHOWCASE_SORTS)[number];

export const SHOWCASE_LIST_DEFAULT_PAGE_SIZE = 25;
export const SHOWCASE_LIST_MAX_PAGE_SIZE = 100;
const TEXT_MAX = 120;

const STATUS_RANK: Readonly<Record<ShowcaseStatus, number>> = {
  draft: 0,
  live: 1,
  scheduled: 2,
  paused: 3,
  ended: 4,
  archived: 5,
};

export interface ShowcaseListRowView extends ShowcaseSummaryView {
  /** Of the draft, or of the live version when there is no draft. */
  readonly layout: ShowcaseLayout | null;
  readonly sourceKind: SourceKind | null;
  /** Pages whose published version shows it, and pages whose draft holds it. */
  readonly publishedPages: number;
  readonly draftPages: number;
  /**
   * What buyers were shown at the last health check, for a live showcase whose check names its
   * current live version; null otherwise (not live, not checked yet, or changed since).
   */
  readonly health: ShowcaseHealthView | null;
  /** Live or scheduled, with an end within {@link ENDS_SOON_DAYS} days. */
  readonly endsSoon: boolean;
  /** Hidden or on its fallback at the last check, or ends soon: the "Needs attention" view. */
  readonly needsAttention: boolean;
}

export interface ShowcaseHealthView {
  readonly shown: ShowcaseShown;
  readonly reason: ShowcaseHiddenReason | null;
  readonly itemCount: number;
  readonly checkedAt: Temporal.Instant;
}

/** A showcase that ends within this many days needs attention (design v5, section 5). */
export const ENDS_SOON_DAYS = 3;

export type ShowcaseListFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'storefront.showcase-not-found' }
  | { readonly code: 'validation.failed'; readonly fields: readonly Field[] }
  | { readonly code: 'batch.too-large'; readonly max: number; readonly total?: number };

type Field = { readonly path: string; readonly code: string };
type Query = Readonly<Record<string, unknown>>;

export interface ShowcaseSelector {
  readonly view: ShowcaseView;
  readonly q: string | null;
  readonly content: (typeof SHOWCASE_CONTENTS)[number] | null;
  readonly layout: ShowcaseLayout | null;
  readonly used: 'used' | 'unused' | null;
}

const SELECTOR_KEYS = ['view', 'q', 'content', 'layout', 'used'];
const LIST_KEYS = new Set([...SELECTOR_KEYS, 'sort', 'direction', 'page', 'pageSize', 'paging']);
const COUNT_KEYS = new Set(['q', 'content', 'layout', 'used']);

const absent = (value: unknown): boolean => value === undefined || value === null || value === '';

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
    const numeric = (key === 'page' || key === 'pageSize') && typeof value === 'number';
    if (allowed.has(key) && typeof value !== 'string' && !numeric) {
      fields.push({ path: key, code: 'type' });
    }
  }
  return fields.length === 0;
}

function numbered(q: Query): Query {
  const out: Record<string, unknown> = { ...q };
  for (const key of ['page', 'pageSize']) {
    const value = out[key];
    if (typeof value === 'string') out[key] = /^\d{1,4}$/.test(value) ? Number(value) : -1;
  }
  return out;
}

function pick<T extends string>(q: Query, key: string, allowed: readonly T[], fields: Field[]) {
  if (absent(q[key])) return null;
  const found = allowed.find((candidate) => candidate === q[key]) ?? null;
  if (found === null) fields.push({ path: key, code: 'value' });
  return found;
}

function readSelector(q: Query, fields: Field[]): ShowcaseSelector {
  const view = pick(q, 'view', SHOWCASE_VIEWS, fields) ?? 'all';
  let text: string | null = null;
  if (!absent(q['q'])) {
    const trimmed = String(q['q']).trim();
    if ([...trimmed].length > TEXT_MAX) fields.push({ path: 'q', code: 'length' });
    else if (/\p{Cc}/u.test(trimmed)) fields.push({ path: 'q', code: 'format' });
    else text = trimmed === '' ? null : trimmed;
  }
  return {
    view,
    q: text,
    content: pick(q, 'content', SHOWCASE_CONTENTS, fields),
    layout: pick(q, 'layout', SHOWCASE_LAYOUTS, fields),
    used: pick(q, 'used', ['used', 'unused'] as const, fields),
  };
}

function filtered(
  rows: readonly ShowcaseListRowView[],
  s: ShowcaseSelector,
): ShowcaseListRowView[] {
  const needle = s.q?.toLowerCase() ?? null;
  return rows.filter(
    (row) =>
      (needle === null || row.internalName.toLowerCase().includes(needle)) &&
      (s.content === null || row.content === s.content) &&
      (s.layout === null || row.layout === s.layout) &&
      (s.used === null || row.publishedPages + row.draftPages > 0 === (s.used === 'used')),
  );
}

const compareMaybe = (a: Temporal.Instant | null, b: Temporal.Instant | null): number =>
  a === null && b === null ? 0 : a === null ? 1 : b === null ? -1 : Temporal.Instant.compare(a, b);

function ordered(
  rows: readonly ShowcaseListRowView[],
  sort: ShowcaseSort,
  direction: SortDirection,
): ShowcaseListRowView[] {
  const sign = direction === 'asc' ? 1 : -1;
  const key = (a: ShowcaseListRowView, b: ShowcaseListRowView): number => {
    switch (sort) {
      case 'name':
        return a.internalName.localeCompare(b.internalName, 'en', { sensitivity: 'base' });
      case 'status':
        return STATUS_RANK[a.status] - STATUS_RANK[b.status];
      case 'starts':
        return compareMaybe(a.startsAt, b.startsAt);
      case 'ends':
        return compareMaybe(a.endsAt, b.endsAt);
      case 'updated':
        return Temporal.Instant.compare(a.updatedAt, b.updatedAt);
    }
  };
  return [...rows].sort(
    (a, b) =>
      sign * key(a, b) ||
      Temporal.Instant.compare(b.updatedAt, a.updatedAt) ||
      a.id.localeCompare(b.id),
  );
}

const defaultDirection = (sort: ShowcaseSort): SortDirection =>
  sort === 'name' || sort === 'status' ? 'asc' : 'desc';

async function readAll(
  deps: StorefrontDependencies,
  context: CallContext,
): Promise<Result<ShowcaseListRowView[], ShowcaseListFailure>> {
  const now = deps.clock.now();
  return deps.unitOfWork.run<ShowcaseListRowView[], ShowcaseListFailure>(
    context.market,
    async () => {
      const rows = await deps.showcases.listShowcases(context.market, MAX_SHOWCASES_LISTED);
      const health = new Map(
        (await deps.showcases.healthRows(context.market)).map((row) => [row.showcaseId, row]),
      );
      const soon = now.add({ hours: 24 * ENDS_SOON_DAYS });
      return ok(
        rows.map((row) => {
          const summary = summaryOf(row, now);
          const checked = health.get(row.id);
          const current =
            checked !== undefined &&
            summary.status === 'live' &&
            checked.versionId === row.liveVersionId &&
            checked.stateCounter === row.stateCounter
              ? {
                  shown: checked.shown,
                  reason: checked.reason,
                  itemCount: checked.itemCount,
                  checkedAt: checked.checkedAt,
                }
              : null;
          const endsSoon =
            (summary.status === 'live' || summary.status === 'scheduled') &&
            row.endsAt !== null &&
            Temporal.Instant.compare(row.endsAt, soon) <= 0;
          return {
            ...summary,
            layout: row.layout,
            sourceKind: row.sourceKind,
            publishedPages: row.publishedPages,
            draftPages: row.draftPages,
            health: current,
            endsSoon,
            needsAttention: endsSoon || (current !== null && current.shown !== 'source'),
          };
        }),
      );
    },
    { readOnly: true },
  );
}

export interface ShowcaseListPage extends ListPage<ShowcaseListRowView> {
  readonly view: ShowcaseView;
}

/** The showcases of the Market: one view and page of them, in the list query contract. */
export async function listShowcases(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<ShowcaseListPage, ShowcaseListFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const fields: Field[] = [];
  const q = input?.query ?? {};
  if (!closedQuery(q, LIST_KEYS, fields)) return err({ code: 'validation.failed', fields });
  const selector = readSelector(q, fields);
  const paged = parseListQuery(numbered(q), {
    sorts: SHOWCASE_SORTS,
    defaultSort: 'updated',
    defaultDirection,
    defaultPageSize: SHOWCASE_LIST_DEFAULT_PAGE_SIZE,
    maxPageSize: SHOWCASE_LIST_MAX_PAGE_SIZE,
    maxPage: Math.ceil(MAX_PAGED_ROWS / SHOWCASE_LIST_DEFAULT_PAGE_SIZE),
  });
  if (!paged.ok) fields.push(...paged.error.fields);
  if (fields.length > 0 || !paged.ok) return err({ code: 'validation.failed', fields });
  const read = await readAll(deps, context);
  if (!read.ok) return read;
  const matching = filtered(read.value, selector).filter(
    (row) =>
      selector.view === 'all' ||
      (selector.view === 'needs-attention' ? row.needsAttention : row.status === selector.view),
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

export type ShowcaseCounts = Readonly<Record<ShowcaseView, number>>;

/** How many showcases each view holds under the same search and filters (the tabs' counts). */
export async function countShowcases(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<ShowcaseCounts, ShowcaseListFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const fields: Field[] = [];
  const q = input?.query ?? {};
  if (!closedQuery(q, COUNT_KEYS, fields)) return err({ code: 'validation.failed', fields });
  const selector = readSelector(q, fields);
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  const read = await readAll(deps, context);
  if (!read.ok) return read;
  const counts = Object.fromEntries(SHOWCASE_VIEWS.map((view) => [view, 0])) as Record<
    ShowcaseView,
    number
  >;
  for (const row of filtered(read.value, selector)) {
    counts.all += 1;
    counts[row.status] += 1;
    if (row.needsAttention) counts['needs-attention'] += 1;
  }
  return ok(counts);
}

// --- the export ---------------------------------------------------------------------------------

export const SHOWCASE_EXPORT_COLUMNS = ['layout', 'pages', 'updated', 'draft'] as const;
export type ShowcaseExportColumn = (typeof SHOWCASE_EXPORT_COLUMNS)[number];
/** Chosen rows one export may name: the same cap as the selection of a page. */
export const SHOWCASE_EXPORT_MAX_IDS = 200;

const EXPORT_KEYS = new Set([...SELECTOR_KEYS, 'sort', 'direction', 'format', 'columns', 'ids']);

const HEADERS: Readonly<Record<ShowcaseExportColumn | 'base', readonly string[]>> = {
  base: ['Showcase ID', 'Name', 'Content', 'Status', 'Starts (UTC)', 'Ends (UTC)'],
  layout: ['Layout'],
  pages: ['Pages (published)', 'Pages (draft)'],
  updated: ['Updated (UTC)'],
  draft: ['Has draft'],
};
const CONTENT_LABELS: Readonly<Record<string, string>> = {
  product: 'Products',
  brand: 'Brands',
  category: 'Categories',
};
const STATUS_LABELS: Readonly<Record<ShowcaseStatus, string>> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  live: 'Live',
  paused: 'Paused',
  ended: 'Ended',
  archived: 'Archived',
};

function cellsOf(column: ShowcaseExportColumn, row: ShowcaseListRowView): ExportCell[] {
  switch (column) {
    case 'layout':
      return [row.layout ?? ''];
    case 'pages':
      return [row.publishedPages, row.draftPages];
    case 'updated':
      return [row.updatedAt.toString()];
    case 'draft':
      return [row.hasDraft ? 'Yes' : 'No'];
  }
}

/**
 * The library as a CSV or XLSX file: the chosen showcases (`ids`) or what the view, search and
 * filters match in the list's sort, at most 10,000. Names are written as text (the CSV writer
 * guards formulas).
 */
export async function exportShowcases(
  deps: StorefrontDependencies & { readonly sheetWriter: SheetWriter },
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<ExportFile, ShowcaseListFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const fields: Field[] = [];
  const q = input?.query ?? {};
  if (!closedQuery(q, EXPORT_KEYS, fields)) return err({ code: 'validation.failed', fields });
  const format = parseExportFormat(q['format']);
  if (!format.ok) return format;
  const columns = parseExportColumns(q['columns'], SHOWCASE_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const read = await readAll(deps, context);
  if (!read.ok) return read;

  let rows: ShowcaseListRowView[];
  if (!absent(q['ids'])) {
    const listed = parseExportIds(q['ids'] as string, SHOWCASE_EXPORT_MAX_IDS, (part) =>
      showcaseIdOf(part.trim().toLowerCase()),
    );
    if (!listed.ok) return listed;
    const byId = new Map<string, ShowcaseListRowView>(read.value.map((row) => [row.id, row]));
    const picked = listed.value.map((id) => byId.get(id));
    if (picked.some((row) => row === undefined)) {
      return err({ code: 'storefront.showcase-not-found' });
    }
    rows = picked as ShowcaseListRowView[];
  } else {
    const selector = readSelector(q, fields);
    const sort = SHOWCASE_SORTS.find((candidate) => candidate === q['sort']) ?? 'updated';
    if (!absent(q['sort']) && q['sort'] !== sort) fields.push({ path: 'sort', code: 'value' });
    let direction = defaultDirection(sort);
    if (!absent(q['direction'])) {
      if (q['direction'] !== 'asc' && q['direction'] !== 'desc') {
        fields.push({ path: 'direction', code: 'value' });
      } else direction = q['direction'];
    }
    if (fields.length > 0) return err({ code: 'validation.failed', fields });
    rows = ordered(
      filtered(read.value, selector).filter(
        (row) => selector.view === 'all' || row.status === selector.view,
      ),
      sort,
      direction,
    );
    const size = checkExportSize(rows.length);
    if (!size.ok) return size;
  }

  const optional = columns.value;
  const batches: (readonly (readonly ExportCell[])[])[] = [
    [[...HEADERS.base, ...optional.flatMap((column) => HEADERS[column])]],
    rows.map((row) => [
      row.id,
      row.internalName,
      CONTENT_LABELS[row.content] ?? row.content,
      STATUS_LABELS[row.status],
      row.startsAt?.toString() ?? '',
      row.endsAt?.toString() ?? '',
      ...optional.flatMap((column) => cellsOf(column, row)),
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
      baseName: 'showcases',
      sheetName: 'Showcases',
      day: deps.clock.now().toString().slice(0, 10),
      groups,
      sheetWriter: deps.sheetWriter,
    }),
  );
}

/** What a saved filter of the list holds: the same reading the list, counts and export use. */
export function readShowcaseSelector(
  q: Readonly<Record<string, unknown>>,
  fields: { path: string; code: string }[],
): ShowcaseSelector {
  return readSelector(q, fields);
}
