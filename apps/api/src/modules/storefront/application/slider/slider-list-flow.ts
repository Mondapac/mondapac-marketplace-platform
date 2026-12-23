import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  MAX_PAGED_ROWS,
  listPage,
  parseListQuery,
  type ListPage,
  type SortDirection,
} from '../../../../platform/list-query';
import {
  buildExportFile,
  checkExportSize,
  parseExportColumns,
  parseExportFormat,
  parseExportIds,
  type ExportCell,
  type ExportFile,
  type SheetWriter,
} from '../../../../platform/list-export';
import { SCHEDULE_DAYS, sliderSchedule, type TimeSpan } from '../../domain/slider-schedule';
import { SLIDER_VIEWS, type SlideWhen, type SliderView } from '../../domain/sliders';
import type { SliderDependencies } from '../storefront-dependencies';
import { readSliderEntries, sliderIdOf, zoneOf, type SliderListEntry } from './slider-flow';
import type { SliderFailure, SliderRowView, SliderStatus } from './slider-views';

// CMS › Sliders as a super list (slider design v5, section 5 and phase 3, PR 3.1): views with their
// counts, one search box that also reads the words of the slides, the view, "on a page" and
// "unpublished changes" filters, a sort, page numbers, saved filters (`lists`) and the export. A
// Market holds at most 100 sliders, so the library is read once and cut in memory, the way the
// Showcases list is; the live state of a row follows the clock and the owners' answers, so it is
// never a column to filter on in the database. The Schedule page (`sliderSchedules`) reads the same
// library. A read: nothing changes here.

export const SLIDER_LIST_VIEWS = ['all', 'live', 'needs-attention', 'draft', 'paused'] as const;
export type SliderListView = (typeof SLIDER_LIST_VIEWS)[number];

export const SLIDER_SORTS = ['updated', 'name', 'live', 'next'] as const;
export type SliderSort = (typeof SLIDER_SORTS)[number];

export const SLIDER_LIST_DEFAULT_PAGE_SIZE = 25;
export const SLIDER_LIST_MAX_PAGE_SIZE = 100;
const TEXT_MAX = 120;

type Field = { readonly path: string; readonly code: string };
type Query = Readonly<Record<string, unknown>>;

export type SliderListFailure =
  | Exclude<SliderFailure, { readonly code: 'validation.failed' }>
  | { readonly code: 'validation.failed'; readonly fields: readonly Field[] }
  | { readonly code: 'batch.too-large'; readonly max: number; readonly total?: number };

export interface SliderSelector {
  readonly view: SliderListView;
  readonly q: string | null;
  /** Hero, Peek or Cards. */
  readonly kind: SliderView | null;
  readonly used: 'used' | 'unused' | null;
  /** `yes`: published, with changes buyers do not see yet. */
  readonly changes: 'yes' | null;
}

const SELECTOR_KEYS = ['view', 'q', 'kind', 'used', 'changes'];
const LIST_KEYS = new Set([...SELECTOR_KEYS, 'sort', 'direction', 'page', 'pageSize', 'paging']);
const COUNT_KEYS = new Set(['q', 'kind', 'used', 'changes']);
const EXPORT_KEYS = new Set([...SELECTOR_KEYS, 'sort', 'direction', 'format', 'columns', 'ids']);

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

function readSelector(q: Query, fields: Field[]): SliderSelector {
  const view = pick(q, 'view', SLIDER_LIST_VIEWS, fields) ?? 'all';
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
    kind: pick(q, 'kind', SLIDER_VIEWS, fields),
    used: pick(q, 'used', ['used', 'unused'] as const, fields),
    changes: pick(q, 'changes', ['yes'] as const, fields),
  };
}

/** What a saved filter of the list holds: the same reading the list, counts and export use. */
export function readSliderSelector(q: Query, fields: Field[]): SliderSelector {
  return readSelector(q, fields);
}

const LIVE: readonly SliderStatus[] = ['published', 'changed'];

function inView(row: SliderRowView, view: SliderListView): boolean {
  switch (view) {
    case 'all':
      return true;
    case 'live':
      return LIVE.includes(row.status);
    case 'needs-attention':
      return row.warnings > 0;
    case 'draft':
    case 'paused':
      return row.status === view;
  }
}

function filtered(entries: readonly SliderListEntry[], s: SliderSelector): SliderListEntry[] {
  const needle = s.q?.toLowerCase() ?? null;
  return entries.filter(
    ({ row, words }) =>
      (needle === null || words.includes(needle)) &&
      (s.kind === null || row.view === s.kind) &&
      (s.used === null || row.onPage === (s.used === 'used')) &&
      (s.changes === null || row.status === 'changed'),
  );
}

const compareMaybe = (a: Temporal.Instant | null, b: Temporal.Instant | null): number =>
  a === null && b === null ? 0 : a === null ? 1 : b === null ? -1 : Temporal.Instant.compare(a, b);

function ordered(
  entries: readonly SliderListEntry[],
  sort: SliderSort,
  direction: SortDirection,
): SliderListEntry[] {
  const sign = direction === 'asc' ? 1 : -1;
  const key = (a: SliderRowView, b: SliderRowView): number => {
    switch (sort) {
      case 'name':
        return a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
      case 'live':
        return a.slides.live - b.slides.live;
      case 'next':
        return compareMaybe(a.nextChange?.at ?? null, b.nextChange?.at ?? null);
      case 'updated':
        return Temporal.Instant.compare(a.updatedAt, b.updatedAt);
    }
  };
  // A row with no change in 30 days sorts last whichever way (Reza, PR 3.1 review).
  const empties = (a: SliderRowView, b: SliderRowView): number =>
    sort === 'next' ? Number(a.nextChange === null) - Number(b.nextChange === null) : 0;
  return [...entries].sort(
    (a, b) =>
      empties(a.row, b.row) ||
      sign * key(a.row, b.row) ||
      Temporal.Instant.compare(b.row.updatedAt, a.row.updatedAt) ||
      a.row.id.localeCompare(b.row.id),
  );
}

const defaultDirection = (sort: SliderSort): SortDirection =>
  sort === 'name' || sort === 'next' ? 'asc' : 'desc';

export interface SliderListPage extends ListPage<SliderRowView> {
  readonly view: SliderListView;
}

/** The sliders of the Market: one view and page of them, in the list query contract. */
export async function listSliderPage(
  deps: SliderDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<SliderListPage, SliderListFailure>> {
  const fields: Field[] = [];
  const q = input?.query ?? {};
  if (!closedQuery(q, LIST_KEYS, fields)) return err({ code: 'validation.failed', fields });
  const selector = readSelector(q, fields);
  const paged = parseListQuery(numbered(q), {
    sorts: SLIDER_SORTS,
    defaultSort: 'updated',
    defaultDirection,
    defaultPageSize: SLIDER_LIST_DEFAULT_PAGE_SIZE,
    maxPageSize: SLIDER_LIST_MAX_PAGE_SIZE,
    maxPage: Math.ceil(MAX_PAGED_ROWS / SLIDER_LIST_DEFAULT_PAGE_SIZE),
  });
  if (!paged.ok) fields.push(...paged.error.fields);
  if (fields.length > 0 || !paged.ok) return err({ code: 'validation.failed', fields });
  const read = await readSliderEntries(deps, context, true);
  if (!read.ok) return read;
  const matching = filtered(read.value, selector).filter(({ row }) => inView(row, selector.view));
  const sorted = ordered(matching, paged.value.sort, paged.value.direction).map(({ row }) => row);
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

export type SliderCounts = Readonly<Record<SliderListView, number>>;

/** How many sliders each view holds under the same search and filters (the tabs' counts). */
export async function countSliders(
  deps: SliderDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<SliderCounts, SliderListFailure>> {
  const fields: Field[] = [];
  const q = input?.query ?? {};
  if (!closedQuery(q, COUNT_KEYS, fields)) return err({ code: 'validation.failed', fields });
  const selector = readSelector(q, fields);
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  const read = await readSliderEntries(deps, context);
  if (!read.ok) return read;
  const counts = Object.fromEntries(SLIDER_LIST_VIEWS.map((view) => [view, 0])) as Record<
    SliderListView,
    number
  >;
  for (const { row } of filtered(read.value, selector)) {
    for (const view of SLIDER_LIST_VIEWS) if (inView(row, view)) counts[view] += 1;
  }
  return ok(counts);
}

// --- the export ---------------------------------------------------------------------------------

export const SLIDER_EXPORT_COLUMNS = ['slides', 'page', 'next', 'updated'] as const;
export type SliderExportColumn = (typeof SLIDER_EXPORT_COLUMNS)[number];
/** Chosen rows one export may name: the same cap as the selection of a page. */
export const SLIDER_EXPORT_MAX_IDS = 200;

const HEADERS: Readonly<Record<SliderExportColumn | 'base', readonly string[]>> = {
  base: ['Slider ID', 'Name', 'View', 'Status', 'Needs attention'],
  slides: ['Slides', 'Slides live now'],
  page: ['On a page'],
  next: ['Next change (UTC)', 'Slides starting', 'Slides ending'],
  updated: ['Updated (UTC)', 'Updated by'],
};
const VIEW_LABELS: Readonly<Record<SliderView, string>> = {
  hero: 'Hero',
  peek: 'Peek',
  cards: 'Cards',
};
const STATUS_LABELS: Readonly<Record<SliderStatus, string>> = {
  draft: 'Draft',
  published: 'Live',
  changed: 'Live, unpublished changes',
  paused: 'Paused',
};

function cellsOf(column: SliderExportColumn, row: SliderRowView): ExportCell[] {
  switch (column) {
    case 'slides':
      return [row.slides.total, row.slides.live];
    case 'page':
      return [row.onPage ? 'Yes' : 'No'];
    case 'next':
      return row.nextChange === null
        ? ['', '', '']
        : [row.nextChange.at.toString(), row.nextChange.starts, row.nextChange.ends];
    case 'updated':
      return [row.updatedAt.toString(), row.updatedBy.displayName ?? ''];
  }
}

/**
 * The library as a CSV or XLSX file: the chosen sliders (`ids`) or what the view, search and
 * filters match in the list's sort. Names are written as text (the CSV writer guards formulas).
 */
export async function exportSliders(
  deps: SliderDependencies & { readonly sheetWriter: SheetWriter },
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<ExportFile, SliderListFailure>> {
  const fields: Field[] = [];
  const q = input?.query ?? {};
  if (!closedQuery(q, EXPORT_KEYS, fields)) return err({ code: 'validation.failed', fields });
  const format = parseExportFormat(q['format']);
  if (!format.ok) return format;
  const columns = parseExportColumns(q['columns'], SLIDER_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const read = await readSliderEntries(deps, context, true);
  if (!read.ok) return read;

  let rows: SliderRowView[];
  if (!absent(q['ids'])) {
    const listed = parseExportIds(q['ids'] as string, SLIDER_EXPORT_MAX_IDS, (part) =>
      sliderIdOf(part.trim().toLowerCase()),
    );
    if (!listed.ok) return listed;
    const byId = new Map<string, SliderRowView>(read.value.map(({ row }) => [row.id, row]));
    const picked = listed.value.map((id) => byId.get(id));
    if (picked.some((row) => row === undefined)) {
      return err({ code: 'storefront.slider-not-found' });
    }
    rows = picked as SliderRowView[];
  } else {
    const selector = readSelector(q, fields);
    const sort = SLIDER_SORTS.find((candidate) => candidate === q['sort']) ?? 'updated';
    if (!absent(q['sort']) && q['sort'] !== sort) fields.push({ path: 'sort', code: 'value' });
    let direction = defaultDirection(sort);
    if (!absent(q['direction'])) {
      if (q['direction'] !== 'asc' && q['direction'] !== 'desc') {
        fields.push({ path: 'direction', code: 'value' });
      } else direction = q['direction'];
    }
    if (fields.length > 0) return err({ code: 'validation.failed', fields });
    rows = ordered(
      filtered(read.value, selector).filter(({ row }) => inView(row, selector.view)),
      sort,
      direction,
    ).map(({ row }) => row);
    const size = checkExportSize(rows.length);
    if (!size.ok) return size;
  }

  // No `columns`: every column (the list's Export sends none).
  const optional = absent(q['columns']) ? SLIDER_EXPORT_COLUMNS : columns.value;
  const batches: (readonly (readonly ExportCell[])[])[] = [
    [[...HEADERS.base, ...optional.flatMap((column) => HEADERS[column])]],
    rows.map((row) => [
      row.id,
      row.name,
      VIEW_LABELS[row.view],
      STATUS_LABELS[row.status],
      row.warnings,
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
      baseName: 'sliders',
      sheetName: 'Sliders',
      day: deps.clock.now().toString().slice(0, 10),
      groups,
      sheetWriter: deps.sheetWriter,
    }),
  );
}

// --- the Schedule page --------------------------------------------------------------------------

export interface SliderScheduleSlideView {
  readonly id: string;
  /** Its headline, else the description of its picture, else its small label; null: none. */
  readonly name: string | null;
  readonly when: SlideWhen;
  readonly off: boolean;
  readonly followsOffer: boolean;
  readonly fallback: boolean;
  readonly spans: readonly TimeSpan[];
}

export interface SliderScheduleRow {
  readonly id: string;
  readonly name: string;
  readonly view: SliderView;
  readonly paused: boolean;
  readonly onPage: boolean;
  readonly hasFallback: boolean;
  readonly slides: readonly SliderScheduleSlideView[];
  /** Where no slide but the fallback is on by its times. */
  readonly gaps: readonly TimeSpan[];
}

export interface SliderScheduleView {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
  /** The Market's zone: the days and every weekly hour are its own. */
  readonly timeZone: string | null;
  readonly days: number;
  readonly sliders: readonly SliderScheduleRow[];
}

/**
 * The Schedule page (design sample 10): every published slider's slides by their own times over
 * the next {@link SCHEDULE_DAYS} days, from the start of today in the Market's zone, and where it
 * has nothing to show. Sliders a page shows come first, then by name.
 */
export async function sliderSchedules(
  deps: SliderDependencies,
  context: CallContext,
): Promise<Result<SliderScheduleView, SliderListFailure>> {
  const read = await readSliderEntries(deps, context);
  if (!read.ok) return read;
  const zone = zoneOf(deps, context);
  const now = deps.clock.now();
  const from =
    zone === null
      ? now
      : now.toZonedDateTimeISO(zone).toPlainDate().toZonedDateTime({ timeZone: zone }).toInstant();
  const to =
    zone === null
      ? from.add({ hours: 24 * SCHEDULE_DAYS })
      : from
          .toZonedDateTimeISO(zone)
          .toPlainDate()
          .add({ days: SCHEDULE_DAYS })
          .toZonedDateTime({ timeZone: zone })
          .toInstant();
  return ok({
    from,
    to,
    timeZone: zone,
    days: SCHEDULE_DAYS,
    sliders: read.value
      .flatMap(({ row, published: document, off }): SliderScheduleRow[] => {
        // Never published: nothing of it can be on the site.
        if (document === null) return [];
        const schedule = sliderSchedule(document, off, from, to, zone);
        return [
          {
            id: row.id,
            name: row.name,
            view: row.view,
            paused: row.status === 'paused',
            onPage: row.onPage,
            hasFallback: document.fallbackSlideId !== null,
            slides: document.slides.map((slide, index) => {
              const timed = schedule.slides[index]!;
              return {
                id: slide.id,
                name: slide.headline ?? slide.picture?.alt ?? slide.label,
                when: slide.when,
                off: timed.off,
                followsOffer: timed.followsOffer,
                fallback: timed.fallback,
                spans: timed.spans,
              };
            }),
            gaps: schedule.gaps,
          },
        ];
      })
      .sort(
        (a, b) =>
          Number(b.onPage) - Number(a.onPage) ||
          a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
      ),
  });
}
