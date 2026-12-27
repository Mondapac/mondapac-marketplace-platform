import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { parseExportFormat } from '../../../platform/list-export';
import { MAX_LIST_PAGE, parseListQuery } from '../../../platform/list-query';
import type { ExportOwnTaxInput } from '../application/use-cases/export-own-tax.use-case';
import type { ExportSellerTaxInput } from '../application/use-cases/export-seller-tax.use-case';
import type { ListSellerTaxInput } from '../application/use-cases/list-seller-tax.use-case';
import type { TaxReportInput } from '../application/use-cases/view-tax-report.use-case';
import { SELLER_TAX_STATUSES } from '../domain/seller-tax';
import {
  SELLER_TAX_FILTERS,
  SELLER_TAX_SEARCH_MAX,
  SELLER_TAX_SORTS,
  SELLER_TAX_VIEWS,
  readSellerTaxFilters,
} from '../domain/seller-tax-list';
import { parseTaxPeriod } from '../domain/tax-period';

export interface TaxFieldRefusal {
  readonly path: string;
  readonly code: string;
}

type Refused = readonly TaxFieldRefusal[];
type Fields = Record<string, unknown>;

const PERIOD_FIELDS = ['period', 'from', 'to'];
const PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
/** Rows an export may name one by one; more is "every row of the filter". */
export const EXPORT_MAX_SELLER_TAX_IDS = 200;

// Never the name of an unknown field: a caller could send a store's name as one.
const unknownField = (fields: Fields, known: readonly string[], path: string): Refused =>
  Object.keys(fields).every((key) => known.includes(key)) ? [] : [{ path, code: 'unknown-field' }];

/** The closed query of `GET reporting/admin/tax-report`. */
export function parseTaxReportQuery(query: Fields): Result<TaxReportInput, Refused> {
  const period = parseTaxPeriod(query);
  const problems = [
    ...(period.ok ? [] : period.error),
    ...unknownField(query, PERIOD_FIELDS, 'query'),
  ];
  return problems.length > 0 || !period.ok ? err(problems) : ok({ period: period.value });
}

/** The closed query of `GET reporting/admin/tax-report/export`. */
export function parseOwnTaxExportQuery(query: Fields): Result<ExportOwnTaxInput, Refused> {
  const { format: asked, ...rest } = query;
  const parsed = parseTaxReportQuery(rest);
  const format = parseExportFormat(asked);
  if (!parsed.ok || !format.ok) {
    return err([...(parsed.ok ? [] : parsed.error), ...(format.ok ? [] : format.error.fields)]);
  }
  return ok({ ...parsed.value, format: format.value });
}

const SELECTION_FIELDS = [
  ...PERIOD_FIELDS,
  ...['view', 'q', 'sort', 'direction'],
  ...SELLER_TAX_FILTERS,
];

function parseSelection(body: Fields, problems: TaxFieldRefusal[]) {
  const period = parseTaxPeriod(body);
  if (!period.ok) problems.push(...period.error);
  const asked = body['view'] ?? 'all';
  const view = SELLER_TAX_VIEWS.find((known) => known === asked);
  if (view === undefined) problems.push({ path: 'view', code: 'value' });
  const typed = body['q'] ?? '';
  const isText = typeof typed === 'string' && typed.length <= SELLER_TAX_SEARCH_MAX;
  if (!isText) problems.push({ path: 'q', code: 'format' });
  const q = isText ? typed.trim() : '';
  const filters = readSellerTaxFilters(body, problems);
  const query = parseListQuery(body, {
    sorts: SELLER_TAX_SORTS,
    defaultSort: 'sales',
    defaultPageSize: PAGE_SIZE,
    maxPageSize: MAX_PAGE_SIZE,
    maxPage: MAX_LIST_PAGE,
  });
  if (!query.ok) problems.push(...query.error.fields);
  if (!period.ok || !query.ok) return null;
  const { sort, direction } = query.value;
  return {
    selection: {
      period: period.value,
      filter: { view: view ?? ('all' as const), q: q === '' ? null : q, ...filters },
      sort,
      direction,
    },
    query: query.value,
  };
}

const isRecord = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The closed body of `tax-report/sellers/list`. A refusal names the field, never what was typed. */
export function parseSellerTaxListRequest(body: unknown): Result<ListSellerTaxInput, Refused> {
  if (!isRecord(body)) return err([{ path: 'body', code: 'type' }]);
  const problems: TaxFieldRefusal[] = [];
  const parsed = parseSelection(body, problems);
  problems.push(...unknownField(body, [...SELECTION_FIELDS, 'page', 'pageSize', 'paging'], 'body'));
  if (problems.length > 0 || parsed === null) return err(problems);
  return ok({ ...parsed.selection, query: parsed.query });
}

const isRowId = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  const [seller, status, ...rest] = value.split(':');
  return (
    rest.length === 0 && parseId(seller ?? '').ok && SELLER_TAX_STATUSES.some((s) => s === status)
  );
};

/** The closed body of `tax-report/sellers/export`. */
export function parseSellerTaxExportRequest(body: unknown): Result<ExportSellerTaxInput, Refused> {
  if (!isRecord(body)) return err([{ path: 'body', code: 'type' }]);
  const problems: TaxFieldRefusal[] = [];
  const parsed = parseSelection(body, problems);
  const format = parseExportFormat(body['format']);
  if (!format.ok) problems.push(...format.error.fields);
  const { ids: named } = body;
  let ids: readonly string[] | null = null;
  if (named !== undefined) {
    if (!Array.isArray(named)) problems.push({ path: 'ids', code: 'type' });
    else if (named.length === 0 || named.length > EXPORT_MAX_SELLER_TAX_IDS) {
      problems.push({ path: 'ids', code: 'range' });
    } else {
      ids = named.filter(isRowId);
      if (ids.length !== named.length) problems.push({ path: 'ids', code: 'format' });
    }
  }
  problems.push(...unknownField(body, [...SELECTION_FIELDS, 'format', 'ids'], 'body'));
  if (problems.length > 0 || parsed === null || !format.ok) return err(problems);
  return ok({ ...parsed.selection, format: format.value, ids });
}
