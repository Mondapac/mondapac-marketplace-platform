// The shared parts of a page-numbered super list of the admin panel (Catalogue lists): the query,
// what the API answers (the list query contract of `platform/list-query`) and the list's config.

import type { ReactNode } from 'react';
import type { ListFilterControl, MenuItem, SuperColumn, SuperTableRowLink } from '../index.ts';

export type ListPagingMode = 'pages' | 'prev-next';
export type Direction = 'asc' | 'desc';

export const PAGE_SIZE = 25;
/**
 * The deepest row page numbers reach, on every list of both panels: the cap of the API
 * (`MAX_PAGED_ROWS` of `platform/list-query`). It guards the database, not the person reading: no
 * list is expected to come near it, so every list pages to its last row.
 */
export const MAX_PAGED_ROWS = 1_000_000;

/** What a list asks for: its built-in tab, the search text, the filters, the sort and the page. */
export interface PagedQuery {
  readonly tab: string;
  readonly q: string;
  readonly filters: Readonly<Record<string, string>>;
  readonly sort: string;
  readonly direction: Direction;
  readonly page: number;
}

/** The answer of a list route that follows the list query contract. */
export interface PagedAnswer<Row> {
  readonly items: readonly Row[];
  /** Rows matching over all pages; null with Previous and next. */
  readonly total: number | null;
  /**
   * The route stopped counting at `total` and more rows match: the list shows "10,000+". Its namespace
   * then has `match-capped`, `range-capped`, `narrow-capped` and `selection.{all,select-all}-capped`.
   */
  readonly totalCapped?: boolean;
  readonly page: number;
  readonly pageSize: number;
  readonly paging: ListPagingMode;
  readonly hasNext: boolean;
}

export interface PagedFilterField {
  readonly id: string;
  readonly label: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  /**
   * A date field: the options are presets ("Last 7 days"), the value kept in the filters is the
   * preset id, and the list route is asked for the instants it means as these two query keys
   * (`from` at or after, `to` before), read at each load by the list's `dateRange`.
   */
  readonly range?: { readonly from: string; readonly to: string };
  /**
   * A typed value (an amount): its own control in place of the options, and its whole chip ("Amount
   * from $60.00"). The field's label joins the value by itself, so no "is" stands between them. The
   * control says `invalid` while what is typed is not a value the route can take.
   */
  readonly typed?: {
    readonly control: (control: ListFilterControl) => ReactNode;
    readonly chip: (value: string) => string;
  };
}

/** The instants a date preset means: `from` at or after, `to` before (ISO 8601 with an offset). */
export interface PagedInstantRange {
  readonly from: string;
  readonly to: string;
}

/** What turns a date field's preset id into instants; null when it cannot (the filter is left out). */
export interface PagedDateRanges {
  readonly fields: readonly PagedFilterField[];
  readonly resolve: (preset: string) => PagedInstantRange | null;
}

/**
 * Every ticked row, on whatever page it is, or everything the list matches now (`total` is null when
 * the route did not count them all).
 */
export type PagedSelection =
  | {
      readonly kind: 'ids';
      readonly ids: readonly string[];
      /** The order of the list the rows were ticked in. */
      readonly direction?: Direction;
    }
  | { readonly kind: 'all'; readonly query: PagedQuery; readonly total: number | null };

interface PagedBulkActionBase {
  readonly id: string;
  readonly label: string;
  /** Only on these built-in tabs (the rows of another tab cannot take it). */
  readonly tabs?: readonly string[];
}

/** A bulk action on the ticked rows of the page on show (their versions are the ones it showed). */
export interface PagedRowsBulkAction<Row> extends PagedBulkActionBase {
  /** `elsewhere`: how many rows ticked on other pages are left out. */
  readonly run: (rows: readonly Row[], elsewhere: number) => void;
  readonly runSelection?: undefined;
  /** Off for these ticked rows (for example none of them can be deleted); on by default. */
  readonly disabled?: (rows: readonly Row[]) => boolean;
}

/**
 * A bulk action whose route takes ids or the list's own filter: it runs on the whole selection,
 * the rows ticked on other pages and "Select all matching" included.
 */
export interface PagedSelectionBulkAction extends PagedBulkActionBase {
  /** `columns`: the optional columns on show, in their order (a file holds the same ones). */
  readonly runSelection: (selection: PagedSelection, columns: readonly string[]) => void;
}

export type PagedBulkAction<Row> = PagedRowsBulkAction<Row> | PagedSelectionBulkAction;

/** One chip of {@link PagedListConfig.quickFilters}: the field and the value it sets. */
export interface PagedQuickFilter {
  readonly field: string;
  readonly value: string;
}

export interface PagedSort {
  readonly id: string;
  /** "Newest first" and "Oldest first" (the first reads for the default direction). */
  readonly orders: readonly [string, string];
  readonly defaultDirection: Direction;
}

/**
 * What one list is, in words and in code. Every word the shared list shows comes from `ns` (one
 * i18n namespace per list, keys listed in `paged-super-list.tsx`); the list itself only says which
 * route it reads, which tabs, filters, sorts and columns it has and what a row offers.
 */
export interface PagedListConfig<Row> {
  readonly ns: string;
  /** The list route, for example `catalog/admin/variants`. */
  readonly endpoint: string;
  /** The export route and the file name stem; absent when the list has no export yet. */
  readonly exportEndpoint?: string;
  readonly exportName?: string;
  /**
   * The list and its export are asked by POST, the query in the body beside these fields: for a list
   * whose search or ids may never sit in a URL. `ids` and `columns` are then arrays and the page
   * numbers are numbers. Needs `csrfToken`.
   */
  readonly postBody?: Readonly<Record<string, unknown>>;
  /** The export route takes `sort` and `direction` and writes the file in the list's order. */
  readonly exportKeepsSort?: boolean;
  /**
   * The export route takes `ids` (at most 200): with rows ticked one by one, the file holds those
   * rows and the dialog says so (`export.body-selected` with `count`).
   */
  readonly exportSelected?: boolean;
  /** The file columns of a list column that is more than one there (default: its own id). */
  readonly exportColumnIds?: Readonly<Record<string, readonly string[]>>;
  /**
   * The optional columns the export route adds to the file when asked (`columns`): each is sent
   * while it is on show. The number is the most rows the route can make that column for (its
   * `batch.too-large` has it as `max`), or null; past it the list says `export.too-large-<column>`
   * with `max` and `total`.
   */
  readonly exportColumns?: Readonly<Record<string, number | null>>;
  readonly rowId: (row: Row) => string;
  readonly rowName: (row: Row) => string;
  /** Built-in tabs, the first is "all". */
  readonly tabs: readonly string[];
  /** The query parameter a tab other than the first sets to its id (for example `issue`). */
  readonly tabParam?: string;
  /** Query parameters of a tab when one id is not enough (`status=draft`); sent for every tab. */
  readonly tabParams?: (tab: string) => Readonly<Record<string, string | undefined>>;
  /** Absent when the route has no text search (the review queue). */
  readonly search?: {
    readonly max: number;
    /** The query key the route reads (default `q`). */ readonly param?: string;
    /**
     * Text the route can take (an exact id). Other text is not searched; the list says
     * `search.invalid` instead of asking the route.
     */
    readonly accepts?: (text: string) => boolean;
    /** False: the text is never part of a saved filter. */
    readonly saved?: boolean;
  };
  readonly sorts: readonly PagedSort[];
  readonly defaultSort: string;
  /**
   * The filters the list opens with ("When: last 30 days"), as chips like any other: they can be
   * changed and taken off, and Clear all takes them off too.
   */
  readonly startFilters?: Readonly<Record<string, string>>;
  /** Columns always shown (the first is the card's title) and the ones an admin can hide. */
  readonly fixedColumns: readonly string[];
  readonly optionalColumns: readonly string[];
  readonly defaultColumns: readonly string[];
  /**
   * Optional columns that only some tabs have (brands: Similar, on Proposed): the column id and
   * its tabs. On another tab the column is neither shown nor offered in the column picker, and the
   * admin's choice for it is kept.
   */
  readonly columnTabs?: Readonly<Record<string, readonly string[]>>;
  readonly columnDefs: (id: string, header: string) => SuperColumn<Row>;
  readonly rowActions: (row: Row) => readonly MenuItem[];
  /** What is wrong with the filters together (from above to), shown in the panel; null for nothing. */
  readonly filterProblem?: (filters: Readonly<Record<string, string>>) => string | null;
  /** Leaves the Actions column out while no row on the page has an action. */
  readonly hideEmptyActions?: boolean;
  /** Where a click on a row goes (its page, or a dialog): the row opens without the Actions menu. */
  readonly rowLink?: SuperTableRowLink<Row>;
  /**
   * Bulk decisions of a queue (accept, reject), in the Bulk action menu. One with `run` is on only
   * while rows of this page are ticked and runs on those (never on "all matching"); one with
   * `runSelection` runs on the whole selection.
   */
  readonly bulk?: readonly PagedBulkAction<Row>[];
  /**
   * The bulk actions are buttons in the bar over the ticked rows, and Export a button of its own
   * that needs no selection, in place of the Bulk action menu.
   */
  readonly bulkInBar?: boolean;
  /** No row selection, no Bulk action menu and no row Actions (a seller's own read-only list). */
  readonly readOnly?: boolean;
  readonly icon?: 'package' | 'search' | 'columns';
  /** The button of the empty state when nothing is filtered (for example «New brand»). */
  readonly emptyAction?: ReactNode;
  /**
   * One-press filters in a row of chips under the views (brands: Without logo). Each sets one
   * value of a filter-panel field and takes it off again; the field stays in the panel and its chip
   * shows like any filter. The chip's words are `quick.<field>` of the list's namespace.
   */
  readonly quickFilters?: readonly PagedQuickFilter[];
  /**
   * The list's key in the shared saved-filter registry (`lists`): present, the list has saved
   * personal and shared filters as tabs after the built-in ones (it also needs `csrfToken` and the
   * runtime's `savedFiltersPath`). A saved filter holds the search, the filters (the built-in tab's
   * own query parameters included, as the route's payload has no views) and the sort.
   */
  readonly savedKey?: string;
  /**
   * The list's saved payload has a `view` (the registry list declares its views): the built-in tab
   * is saved as `view` and its own query parameters stay out of `filters`. Default: no views, the
   * tab is saved as the parameters it sets.
   */
  readonly savedViews?: boolean;
  /**
   * Whether a saved filter belongs on this list when several lists share one key (the Product
   * review queue and the Revision queue are told apart by `kind`). Default: every one fits.
   */
  readonly savedFits?: (
    filters: Readonly<Record<string, string>>,
    /** The whole document (its `view` too, for a list with `savedViews`). */
    payload: { readonly view?: string; readonly filters: Readonly<Record<string, string>> },
  ) => boolean;
}

export const DEFAULT_PAGED_QUERY = (config: {
  readonly defaultSort: string;
  readonly sorts: readonly PagedSort[];
  readonly tabs: readonly string[];
  readonly startFilters?: Readonly<Record<string, string>>;
}): PagedQuery => ({
  tab: config.tabs[0] ?? 'all',
  q: '',
  filters: config.startFilters ?? {},
  sort: config.defaultSort,
  direction: config.sorts.find((sort) => sort.id === config.defaultSort)?.defaultDirection ?? 'asc',
  page: 1,
});

export type { ReactNode };

/** A translator as the panel's i18n gives it: a key with values, and `has` for optional keys. */
export interface PagedTranslator {
  (key: string, values?: Record<string, string | number>): string;
  has(key: string): boolean;
}

/** What the panel hands the list: its translations, its locale and its same-origin relay call. */
export interface PagedListRuntime {
  readonly useTranslations: (namespace: string) => PagedTranslator;
  readonly useLocale: () => string;
  /** The generic saved-filter routes of the panel's population (`lists/admin/saved-filters`). */
  readonly savedFiltersPath?: string;
  readonly callApi: <T>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
    csrfToken?: string,
  ) => Promise<
    | { readonly ok: true; readonly status: number; readonly body: T }
    | {
        readonly ok: false;
        readonly failure: {
          readonly status: number;
          readonly code: string;
          readonly details?: { readonly max?: number };
        };
      }
  >;
}
