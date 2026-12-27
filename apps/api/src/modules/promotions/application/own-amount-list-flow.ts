import { createHash } from 'node:crypto';
import { err, ok, parseId, parseMinorUnits } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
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
  MAX_PAGED_ROWS,
  listPage,
  parseListQuery,
  type ListPage,
  type SortDirection,
} from '../../../platform/list-query';
import type { FieldIssue } from '../domain/promotion';
import { adminAccountId } from './caller';
import type { PromotionsFailure } from './failures';
import {
  applyFreeDeliveryChange,
  effectiveFreeDelivery,
  lockSettings,
  type AmountChange,
  type FreeDeliveryDependencies,
  type FreeDeliverySettings,
} from './free-delivery-flow';
import { activeSettings, isStillActive } from './market-switch';
import { platformDiscountsWait, type PlatformDiscountsWait } from './platform-discounts';
import type { FreeDeliveryAreas } from './ports/free-delivery-targets';
import type { PromotionsSettings } from './ports/promotions-policy';
import {
  PROMOTION_EXPORT_MAX_IDS,
  PROMOTION_LIST_MAX_PAGE_SIZE,
  PROMOTION_LIST_PAGE_SIZE,
  absent,
  amountCell,
  closedQuery,
  inBatches,
  invalid,
  numbered,
  oneOf,
  readSearchText,
  type PromotionListFailure,
  type Query,
} from './promotion-list-flow';

// "Free delivery by area" and "Free delivery by seller": the areas and the sellers of the Market as
// two super lists, each row with the amount that applies to it. The names belong to other modules,
// so nothing is joined in SQL: the few hundred areas (or at most a few thousand sellers) are read
// once and searched, filtered, sorted and cut here, by one function for the page, the tab counts,
// the file and a bulk change of "everything that matches".

export const OWN_AMOUNT_KINDS = ['areas', 'sellers'] as const;
export type OwnAmountKind = (typeof OWN_AMOUNT_KINDS)[number];

/** `unknown`: an amount whose code is no service area (any more); only the areas have it. */
export const OWN_AMOUNT_VIEWS = {
  areas: ['all', 'own', 'default', 'unknown'],
  sellers: ['all', 'own', 'default'],
} as const;
export type OwnAmountView = (typeof OWN_AMOUNT_VIEWS)['areas'][number];

export const OWN_AMOUNT_SORTS = {
  areas: ['name', 'region', 'amount'],
  sellers: ['name', 'amount'],
} as const;
export type OwnAmountSort = (typeof OWN_AMOUNT_SORTS)['areas'][number];

export const OWN_AMOUNT_EXPORT_COLUMNS = {
  areas: ['region', 'delivers', 'amount', 'source'],
  sellers: ['amount', 'source'],
} as const;
type OwnAmountColumn = (typeof OWN_AMOUNT_EXPORT_COLUMNS)['areas'][number];

/** The filter keys of the lists; a saved filter holds these and nothing else. */
export const OWN_AMOUNT_FILTER_KEYS = {
  areas: ['region', 'delivers', 'amountFrom', 'amountTo'],
  sellers: ['amountFrom', 'amountTo'],
} as const;

/** The most rows one bulk change may touch: each has its own audit entry in the same unit. */
export const MAX_BULK_AMOUNTS = 1000;
const BULK_TIMEOUT_MS = 25_000;
const REGION_PATTERN = /^[A-Za-z0-9 _-]{1,64}$/;
const AREA_CODE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export interface OwnAmountDependencies extends FreeDeliveryDependencies {
  readonly sheetWriter: SheetWriter;
}

export interface OwnAmountSelector {
  readonly view: OwnAmountView;
  readonly q: string | null;
  readonly regions: readonly string[];
  readonly delivers: 'yes' | 'no' | null;
  /** The amount that applies to the row, both ends included. */
  readonly amountFrom: bigint | null;
  readonly amountTo: bigint | null;
}

function readAmount(query: Query, key: string, fields: FieldIssue[]): bigint | null {
  if (absent(query[key])) return null;
  const parsed = parseMinorUnits(query[key]);
  if (parsed.ok && parsed.value >= 0n) return parsed.value;
  fields.push({ path: key, code: 'value' });
  return null;
}

/** The tab, search and filters the list, its counts, its file, a bulk change and a saved filter share. */
export function readOwnAmountSelector(
  kind: OwnAmountKind,
  query: Query,
  fields: FieldIssue[],
): OwnAmountSelector {
  const regions = absent(query['region']) ? [] : String(query['region']).split(',');
  if (regions.length > 50 || regions.some((region) => !REGION_PATTERN.test(region))) {
    fields.push({ path: 'region', code: 'value' });
  }
  const amountFrom = readAmount(query, 'amountFrom', fields);
  const amountTo = readAmount(query, 'amountTo', fields);
  if (amountFrom !== null && amountTo !== null && amountFrom > amountTo) {
    fields.push({ path: 'amountTo', code: 'range' });
  }
  return {
    view: oneOf<OwnAmountView>(query, 'view', OWN_AMOUNT_VIEWS[kind], fields) ?? 'all',
    q: readSearchText(query, fields),
    regions: [...new Set(regions)],
    delivers: oneOf(query, 'delivers', ['yes', 'no'] as const, fields),
    amountFrom,
    amountTo,
  };
}

export interface OwnAmountRow {
  /** The area's code or the seller's id. */
  readonly id: string;
  /** Null: an unknown area, or a seller whose store name cannot be told. */
  readonly name: string | null;
  readonly region: string | null;
  /** Mondapac delivers there; null for a seller and for an unknown area. */
  readonly delivers: boolean | null;
  /** False for an amount whose code is no service area. */
  readonly known: boolean;
  readonly ownMinor: bigint | null;
  /** What applies: its own amount, or the default. */
  readonly amountMinor: bigint;
}

interface LoadedRow extends OwnAmountRow {
  readonly rowId: string | null;
  /** Everything a search looks at, folded. */
  readonly text: readonly string[];
}

/** The settings the page shows around the list. */
export interface OwnAmountSettings {
  readonly enabled: boolean;
  readonly mode: FreeDeliverySettings['mode'];
  readonly waitingFor: PlatformDiscountsWait | null;
  readonly currency: string;
  /** What a row without an amount of its own uses. */
  readonly defaultMinor: bigint;
  /** What a bulk change must be made against. */
  readonly version: number;
}

interface Loaded {
  readonly settings: OwnAmountSettings;
  readonly rows: readonly LoadedRow[];
  readonly regions: readonly string[];
  /** The area that holds a full postcode; none for the sellers. */
  readonly areaOfPostcode: FreeDeliveryAreas['areaOfPostcode'];
}

const NO_AREAS: FreeDeliveryAreas = { areas: [], areaOfPostcode: () => null };

/** Lower case without accents, so "Yarra" finds "YARRA" and "cafe" finds "Café". */
const fold = (text: string): string =>
  text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();

const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

async function opened(
  deps: OwnAmountDependencies,
  context: CallContext,
): Promise<Result<PromotionsSettings, PromotionsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  return activeSettings(deps, context);
}

/**
 * Every row of the list with the settings. The settings come first: a change made between the two
 * reads leaves an old version here, and a bulk change against it is refused. The names are asked of
 * `sellers` outside the unit; one that fails refuses the list, which is never shown shorter.
 */
async function load(
  deps: OwnAmountDependencies,
  context: CallContext,
  kind: OwnAmountKind,
  policy: PromotionsSettings,
): Promise<Result<Loaded, PromotionsFailure>> {
  const { market } = context;
  const read = await deps.unitOfWork.run<
    {
      readonly free: FreeDeliverySettings;
      readonly stored: ReadonlyMap<string, { readonly id: string; readonly minor: bigint }>;
      readonly directory: FreeDeliveryAreas;
    },
    PromotionsFailure
  >(
    market,
    async () => {
      const free = effectiveFreeDelivery(await deps.freeShipping.find(market), policy);
      const stored = new Map<string, { id: string; minor: bigint }>();
      if (kind === 'areas') {
        for (const row of await deps.thresholds.list(market)) {
          stored.set(row.zoneCode, { id: row.id, minor: row.thresholdMinor });
        }
        return ok({
          free,
          stored,
          directory: await deps.freeDeliveryTargets.areaDirectory(market),
        });
      }
      for (const row of await deps.freeShipping.listSellers(market)) {
        stored.set(row.sellerId, { id: row.id, minor: row.thresholdMinor });
      }
      return ok({ free, stored, directory: NO_AREAS });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { free, stored, directory } = read.value;
  const { areas } = directory;
  const defaultMinor = kind === 'areas' ? free.defaultMinor : free.sellerDefaultMinor;
  const rows: LoadedRow[] = [];
  const add = (
    row: Omit<LoadedRow, 'rowId' | 'ownMinor' | 'amountMinor' | 'text'>,
    texts: readonly string[],
  ) => {
    const own = stored.get(row.id) ?? null;
    rows.push({
      ...row,
      rowId: own?.id ?? null,
      ownMinor: own?.minor ?? null,
      amountMinor: own?.minor ?? defaultMinor,
      text: texts.map(fold),
    });
  };

  if (kind === 'areas') {
    for (const { code, names, region, deliveryEnabled } of areas) {
      add({ id: code, name: names.en ?? code, region, delivers: deliveryEnabled, known: true }, [
        code,
        ...Object.values(names),
      ]);
    }
    const codes = new Set(areas.map((area) => area.code));
    for (const code of stored.keys()) {
      if (codes.has(code)) continue;
      add({ id: code, name: null, region: null, delivers: null, known: false }, [code]);
    }
  } else {
    const approved = await deps.freeDeliveryTargets.approvedStoreNames(context);
    if (approved === 'unavailable') return err({ code: 'promotions.unavailable' });
    // A seller that is not approved (any more) is here only while it has an amount of its own.
    const others = [...stored.keys()].filter((id) => !approved.has(id as Id<'Seller'>));
    const names =
      others.length === 0
        ? new Map<Id<'Seller'>, string | null>()
        : await deps.freeDeliveryTargets.storeNames(context, others as Id<'Seller'>[]);
    if (names === 'unavailable') return err({ code: 'promotions.unavailable' });
    const seller = (id: string, name: string | null) =>
      add({ id, name, region: null, delivers: null, known: true }, [
        id,
        ...(name === null ? [] : [name]),
      ]);
    for (const [id, name] of approved) seller(id, name);
    for (const id of others) seller(id, names.get(id as Id<'Seller'>) ?? null);
  }
  return ok({
    settings: {
      enabled: free.enabled,
      mode: free.mode,
      waitingFor: platformDiscountsWait(policy, 'platform-free-delivery'),
      currency: policy.currency,
      defaultMinor,
      version: free.version,
    },
    rows,
    regions: [
      ...new Set(areas.flatMap((area) => (area.region === null ? [] : [area.region]))),
    ].sort(collator.compare),
    areaOfPostcode: directory.areaOfPostcode,
  });
}

function inView(row: OwnAmountRow, view: OwnAmountView): boolean {
  if (view === 'unknown') return !row.known;
  return (
    row.known &&
    (view === 'all' || (view === 'own' ? row.ownMinor !== null : row.ownMinor === null))
  );
}

/** The rows the search and the filters match, in every tab. */
function matching(
  { rows, areaOfPostcode }: Loaded,
  selector: OwnAmountSelector,
): readonly LoadedRow[] {
  const { q, regions, delivers, amountFrom, amountTo } = selector;
  const text = q === null ? null : fold(q);
  // A full postcode also finds the area that holds it.
  const holder = q === null ? null : areaOfPostcode(q);
  return rows.filter(
    (row) =>
      (text === null || row.id === holder || row.text.some((one) => one.includes(text))) &&
      (regions.length === 0 || (row.region !== null && regions.includes(row.region))) &&
      (delivers === null || row.delivers === (delivers === 'yes')) &&
      (amountFrom === null || row.amountMinor >= amountFrom) &&
      (amountTo === null || row.amountMinor <= amountTo),
  );
}

/** Rows without a value for the sort come last both ways; the id settles a tie. */
function sorted(
  rows: readonly LoadedRow[],
  sort: OwnAmountSort,
  direction: SortDirection,
): readonly LoadedRow[] {
  const sign = direction === 'desc' ? -1 : 1;
  const byText = (a: string | null, b: string | null): number =>
    a === null || b === null
      ? Number(a === null) - Number(b === null)
      : sign * collator.compare(a, b);
  const byName = (a: LoadedRow, b: LoadedRow) => byText(a.name, b.name);
  const compare = (a: LoadedRow, b: LoadedRow): number => {
    if (sort === 'amount' && a.amountMinor !== b.amountMinor) {
      return a.amountMinor < b.amountMinor ? -sign : sign;
    }
    return (sort === 'region' ? byText(a.region, b.region) : 0) || byName(a, b);
  };
  return [...rows].sort((a, b) => compare(a, b) || (a.id < b.id ? -1 : 1));
}

const shown = (row: LoadedRow): OwnAmountRow => ({
  id: row.id,
  name: row.name,
  region: row.region,
  delivers: row.delivers,
  known: row.known,
  ownMinor: row.ownMinor,
  amountMinor: row.amountMinor,
});

export interface OwnAmountInput {
  readonly kind: OwnAmountKind;
  readonly query?: unknown;
}

export interface OwnAmountPage extends ListPage<OwnAmountRow> {
  readonly view: OwnAmountView;
  readonly settings: OwnAmountSettings;
  /** The regions of the Market's areas, for the filter; empty for the sellers. */
  readonly regions: readonly string[];
}

const pageRules = (kind: OwnAmountKind, maxPage: number) => ({
  sorts: OWN_AMOUNT_SORTS[kind] as readonly OwnAmountSort[],
  defaultSort: 'name' as const,
  defaultDirection: () => 'asc' as const,
  defaultPageSize: PROMOTION_LIST_PAGE_SIZE,
  maxPageSize: PROMOTION_LIST_MAX_PAGE_SIZE,
  maxPage,
});

const selectorKeys = (kind: OwnAmountKind) => ['view', 'q', ...OWN_AMOUNT_FILTER_KEYS[kind]];

/** One tab and page of the list, in the list query contract. */
export async function listOwnAmountPage(
  deps: OwnAmountDependencies,
  context: CallContext,
  { kind, query: raw }: OwnAmountInput,
): Promise<Result<OwnAmountPage, PromotionListFailure>> {
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const fields: FieldIssue[] = [];
  const keys = [...selectorKeys(kind), 'sort', 'direction', 'page', 'pageSize', 'paging'];
  const query = closedQuery(raw, keys, fields);
  if (fields.length > 0) return invalid(fields);
  const selector = readOwnAmountSelector(kind, query, fields);
  const paged = parseListQuery(
    numbered(query),
    pageRules(kind, Math.ceil(MAX_PAGED_ROWS / PROMOTION_LIST_PAGE_SIZE)),
  );
  if (!paged.ok) return invalid([...fields, ...paged.error.fields]);
  if (fields.length > 0) return invalid(fields);
  const loaded = await load(deps, context, kind, open.value);
  if (!loaded.ok) return loaded;
  const { settings, regions } = loaded.value;
  const found = matching(loaded.value, selector).filter((row) => inView(row, selector.view));
  const { sort, direction, page, pageSize, paging } = paged.value;
  const start = (page - 1) * pageSize;
  // One more row than the page tells Previous and Next whether there is a next one.
  const rows = sorted(found, sort, direction)
    .slice(start, start + pageSize + (paging === 'pages' ? 0 : 1))
    .map(shown);
  return ok({
    ...listPage(rows, paged.value, paging === 'pages' ? found.length : null),
    view: selector.view,
    settings,
    regions,
  });
}

export type OwnAmountCounts = Readonly<Partial<Record<OwnAmountView, number>>>;

/** How many rows each tab holds under the same search and filters. */
export async function countOwnAmounts(
  deps: OwnAmountDependencies,
  context: CallContext,
  { kind, query: raw }: OwnAmountInput,
): Promise<Result<OwnAmountCounts, PromotionListFailure>> {
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const fields: FieldIssue[] = [];
  const query = closedQuery(raw, ['q', ...OWN_AMOUNT_FILTER_KEYS[kind]], fields);
  if (fields.length > 0) return invalid(fields);
  const selector = readOwnAmountSelector(kind, query, fields);
  if (fields.length > 0) return invalid(fields);
  const loaded = await load(deps, context, kind, open.value);
  if (!loaded.ok) return loaded;
  const found = matching(loaded.value, selector);
  return ok(
    Object.fromEntries(
      OWN_AMOUNT_VIEWS[kind].map((view) => [view, found.filter((row) => inView(row, view)).length]),
    ),
  );
}

// --- the file -----------------------------------------------------------------------------------

const HEADERS: Readonly<Record<OwnAmountColumn, readonly string[]>> = {
  region: ['State'],
  delivers: ['We deliver here'],
  amount: ['Free delivery from', 'Currency'],
  source: ['Own amount or default'],
};

function cellsOf(column: OwnAmountColumn, row: OwnAmountRow, currency: string) {
  switch (column) {
    case 'region':
      return [row.region];
    case 'delivers':
      return [row.delivers === null ? null : row.delivers ? 'Yes' : 'No'];
    case 'amount':
      return [amountCell(row.amountMinor, currency), currency];
    case 'source':
      return [row.ownMinor === null ? 'Default' : 'Own amount'];
  }
}

/** The name as the panel shows it: a seller without one is "Store" and the end of its id. */
const fileName = (kind: OwnAmountKind, row: OwnAmountRow): string =>
  !row.known
    ? 'Not in Service areas'
    : (row.name ?? (kind === 'areas' ? row.id : `Store ${row.id.slice(-8).toUpperCase()}`));

/** The text an export id must be: an area's code or a seller's id. */
function readKey(kind: OwnAmountKind, raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (kind === 'areas') return AREA_CODE_PATTERN.test(raw) ? raw : null;
  const id = parseId<'Seller'>(raw.toLowerCase());
  return id.ok ? id.value : null;
}

/**
 * The list as a CSV or XLSX file: the chosen `ids` (at most 200; one that is not in the list refuses
 * the whole file as not found) or what the tab, search and filters match, in the list's sort. The
 * code or id and the name are always there; `columns` adds the rest.
 */
export async function exportOwnAmounts(
  deps: OwnAmountDependencies,
  context: CallContext,
  { kind, query: raw }: OwnAmountInput,
): Promise<Result<ExportFile, PromotionListFailure>> {
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const fields: FieldIssue[] = [];
  const keys = [...selectorKeys(kind), 'sort', 'direction', 'format', 'columns', 'ids'];
  const query = closedQuery(raw, keys, fields);
  if (fields.length > 0) return invalid(fields);
  const format = parseExportFormat(query['format']);
  if (!format.ok) return format;
  const columns = parseExportColumns<OwnAmountColumn>(
    query['columns'],
    OWN_AMOUNT_EXPORT_COLUMNS[kind],
  );
  if (!columns.ok) return columns;
  const selector = readOwnAmountSelector(kind, query, fields);
  const paged = parseListQuery(
    { sort: query['sort'], direction: query['direction'] },
    pageRules(kind, 1),
  );
  if (!paged.ok) return invalid([...fields, ...paged.error.fields]);
  if (fields.length > 0) return invalid(fields);
  let chosen: ReadonlySet<string> | null = null;
  if (!absent(query['ids'])) {
    const listed = parseExportIds(String(query['ids']), PROMOTION_EXPORT_MAX_IDS, (part) =>
      readKey(kind, part.trim()),
    );
    if (!listed.ok) return listed;
    chosen = new Set(listed.value);
  }
  const loaded = await load(deps, context, kind, open.value);
  if (!loaded.ok) return loaded;
  const { rows, settings } = loaded.value;
  const found =
    chosen === null
      ? matching(loaded.value, selector).filter((row) => inView(row, selector.view))
      : rows.filter((row) => chosen.has(row.id));
  if (chosen !== null && found.length !== chosen.size) return err({ code: 'promotions.not-found' });
  const size = checkExportSize(found.length, found.length);
  if (!size.ok) return size;
  const [idHeader, nameHeader, baseName, sheetName] =
    kind === 'areas'
      ? ['Area code', 'Area', 'free-delivery-areas', 'Free delivery by area']
      : ['Seller ID', 'Seller', 'free-delivery-sellers', 'Free delivery by seller'];
  return ok(
    buildExportFile({
      format: format.value,
      baseName,
      sheetName,
      day: deps.clock.now().toString().slice(0, 10),
      groups: inBatches(
        [idHeader, nameHeader, ...columns.value.flatMap((one) => HEADERS[one])],
        sorted(found, paged.value.sort, paged.value.direction).map((row): readonly ExportCell[] => [
          row.id,
          fileName(kind, row),
          ...columns.value.flatMap((column) => cellsOf(column, row, settings.currency)),
        ]),
      ),
      sheetWriter: deps.sheetWriter,
    }),
  );
}

// --- the bulk change ----------------------------------------------------------------------------

/** `remove` is for amounts of unknown areas, `default` for the rows that have a default to use. */
export const OWN_AMOUNT_ACTIONS = ['set', 'default', 'remove'] as const;
export type OwnAmountAction = (typeof OWN_AMOUNT_ACTIONS)[number];

export interface ChangeOwnAmountsInput {
  readonly kind: OwnAmountKind;
  readonly action?: unknown;
  /** The new amount of `set`, minor units. */
  readonly thresholdMinor?: unknown;
  /** The version of the settings the admin saw. */
  readonly expectedVersion?: unknown;
  /** The chosen rows, or `matching`: the tab, search and filters, as the list takes them. */
  readonly ids?: unknown;
  readonly matching?: unknown;
  /** For `matching`: the `rowsKey` of the dry run whose number the admin saw. */
  readonly expectedRows?: unknown;
  /** Only counts: nothing changes and no code is needed. */
  readonly dryRun?: unknown;
}

export interface OwnAmountsChanged {
  /** The rows asked for, those that already had the amount included. */
  readonly matched: number;
  /** The rows that got another amount (for a dry run: would get). */
  readonly changed: number;
  readonly version: number;
  /** Of a dry run on `matching`: which rows it holds, to send back as `expectedRows`. */
  readonly rowsKey?: string;
}

/** Stands for exactly these rows: the same number of others has another key. */
const keyOfRows = (rows: readonly LoadedRow[]): string =>
  createHash('sha256')
    .update(JSON.stringify(rows.map((row) => row.id).sort()))
    .digest('hex');
const ROWS_KEY = /^[0-9a-f]{64}$/;

interface ParsedChange {
  readonly action: OwnAmountAction;
  readonly amount: bigint | null;
  readonly expectedVersion: number;
  readonly dryRun: boolean;
  readonly target:
    | { readonly ids: ReadonlySet<string> }
    | { readonly selector: OwnAmountSelector; readonly expectedRows: string | null };
}

function parseChange(input: ChangeOwnAmountsInput): Result<ParsedChange, readonly FieldIssue[]> {
  const fields: FieldIssue[] = [];
  const bad = (path: string, code = 'value') => void fields.push({ path, code });
  const { kind, dryRun, expectedVersion, expectedRows } = input;
  const action = OWN_AMOUNT_ACTIONS.find((one) => one === input.action);
  if (action === undefined || (action === 'remove' && kind === 'sellers')) bad('action');
  let amount: bigint | null = null;
  if (action === 'set') {
    const parsed = parseMinorUnits(input.thresholdMinor);
    if (parsed.ok && parsed.value >= 1n) amount = parsed.value;
    else bad('thresholdMinor', input.thresholdMinor === undefined ? 'required' : 'value');
  } else if (input.thresholdMinor !== undefined) bad('thresholdMinor');
  if (!Number.isInteger(expectedVersion)) bad('expectedVersion');
  if (dryRun !== undefined && typeof dryRun !== 'boolean') bad('dryRun');
  if ((input.ids === undefined) === (input.matching === undefined)) bad('ids', 'required');

  const ids = new Set<string>();
  let selector: OwnAmountSelector | null = null;
  if (input.ids !== undefined) {
    if (!Array.isArray(input.ids) || input.ids.length === 0) bad('ids');
    else if (input.ids.length > MAX_BULK_AMOUNTS) bad('ids', 'length');
    else {
      input.ids.forEach((raw: unknown, index) => {
        const id = readKey(kind, raw);
        if (id === null) bad(`ids.${index}`);
        else ids.add(id);
      });
    }
    if (expectedRows !== undefined) bad('expectedRows');
  } else if (input.matching !== undefined) {
    const inner: FieldIssue[] = [];
    const query = closedQuery(input.matching, selectorKeys(kind), inner);
    selector = inner.length > 0 ? null : readOwnAmountSelector(kind, query, inner);
    if (selector !== null && (selector.view === 'unknown') !== (action === 'remove')) {
      inner.push({ path: 'view', code: 'value' });
    }
    fields.push(...inner.map(({ path, code }) => ({ path: `matching.${path}`, code })));
    // Only a dry run may ask which rows there are.
    if (expectedRows === undefined) {
      if (dryRun !== true) bad('expectedRows', 'required');
    } else if (typeof expectedRows !== 'string' || !ROWS_KEY.test(expectedRows)) {
      bad('expectedRows');
    }
  }
  if (fields.length > 0) return err(fields.slice(0, 50));
  return ok({
    action: action!,
    amount,
    expectedVersion: expectedVersion as number,
    dryRun: dryRun === true,
    target:
      selector === null
        ? { ids }
        : { selector, expectedRows: (expectedRows as string | undefined) ?? null },
  });
}

/**
 * Sets, clears or removes the own amount of many rows at once, all of them or none: one version, one
 * code when any amount ends lower, one audit entry a row with a shared batch id. What "everything
 * that matches" holds is worked out here, never taken from the browser; when the settings
 * or the rows are not what the admin saw, nothing changes and the list must be read again.
 */
export async function changeOwnAmounts(
  deps: OwnAmountDependencies,
  context: CallContext,
  input: ChangeOwnAmountsInput,
): Promise<Result<OwnAmountsChanged, PromotionListFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const open = await activeSettings(deps, context);
  if (!open.ok) return open;
  const policy = open.value;
  const { kind } = input;
  const parsed = parseChange(input);
  if (!parsed.ok) return invalid(parsed.error);
  const { action, amount, expectedVersion, dryRun, target } = parsed.value;

  const loaded = await load(deps, context, kind, policy);
  if (!loaded.ok) return loaded;
  const { rows, settings } = loaded.value;
  const outdated = err({ code: 'promotions.free-delivery-changed' as const });
  if (settings.version !== expectedVersion) return outdated;
  let chosen: readonly LoadedRow[];
  if ('ids' in target) {
    // A chosen row may be gone, or no longer be what the action is for (an area was archived).
    chosen = rows.filter((row) => target.ids.has(row.id) && row.known === (action !== 'remove'));
    if (chosen.length !== target.ids.size) return outdated;
  } else {
    const { selector, expectedRows } = target;
    chosen = matching(loaded.value, selector).filter((row) => inView(row, selector.view));
    if (chosen.length > MAX_BULK_AMOUNTS) {
      return err({ code: 'batch.too-large', max: MAX_BULK_AMOUNTS, total: chosen.length });
    }
    // Not only as many rows as the admin was told: the same ones.
    if (expectedRows !== null && keyOfRows(chosen) !== expectedRows) return outdated;
  }
  const changing = chosen.filter((row) => row.ownMinor !== amount);
  const answer = { matched: chosen.length, changed: changing.length };
  if (dryRun || changing.length === 0) {
    const rowsKey = dryRun && 'selector' in target ? { rowsKey: keyOfRows(chosen) } : {};
    return ok({ ...answer, version: settings.version, ...rowsKey });
  }

  const changes = changing.map((row) => ({
    key: row.id,
    rowId: row.rowId,
    own: row.ownMinor,
    next: amount,
    before: row.amountMinor,
    after: amount ?? settings.defaultMinor,
  }));
  const now = deps.clock.now();
  return deps.unitOfWork.run<OwnAmountsChanged, PromotionListFailure>(
    context.market,
    async () => {
      if (!(await isStillActive(deps, context))) return err({ code: 'promotions.disabled' });
      const lock = await lockSettings(deps, context, policy, adminId, now);
      if (!lock.ok) return lock;
      const before = lock.value;
      // Every change of these amounts raises the version, so the amounts read above still hold.
      if (before.version !== expectedVersion) return outdated;
      if (kind === 'areas' && action === 'set') {
        // Archiving an area does not raise it: no amount for one that is gone since.
        const areas = await deps.freeDeliveryTargets.areasOf(context.market);
        const codes = new Set(areas.map((area) => area.code));
        if (!changes.every((one) => codes.has(one.key))) return outdated;
      }
      const wanted = { ...before, version: before.version + 1 };
      const applied = await applyFreeDeliveryChange(deps, context, {
        before,
        wanted,
        zones:
          kind === 'areas'
            ? (changes as readonly AmountChange<string, 'FreeShippingThreshold'>[])
            : [],
        sellers:
          kind === 'sellers'
            ? (changes as unknown as readonly AmountChange<
                Id<'Seller'>,
                'SellerShippingThreshold'
              >[])
            : [],
        currency: settings.currency,
        adminId,
        now,
        batchId: deps.ids.next<'FreeDeliveryBatch'>(),
      });
      if (!applied.ok) return applied;
      return ok({ ...answer, version: wanted.version });
    },
    { timeoutMs: BULK_TIMEOUT_MS },
  );
}
