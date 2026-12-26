import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import { XLSX_CONTENT_TYPE, type SheetWriter } from '../../../../platform/list-export/sheet-writer';
import { CATALOG_PRODUCT_VIEW } from '../../contracts/permissions';
import { DIET_REVIEW_FILTER_KEYS, type AdminDietReviewRow } from '../diet-review/diet-review-rows';
import { invalid, type ValidationFailure } from '../own-reads/own-reads.shared';
import { CSV_BOM, csvLine } from '../products/products-csv';
import {
  DIET_REVIEWS_PAGE_MAX,
  DIET_REVIEWS_SORTS,
  type AdminDietReviewsList,
} from './admin-diet-reviews-list.use-case';

const DIET_REVIEWS_EXPORT_MAX_PAGES = 20;
/** Rows one export may hold (20 pages of 50); the list itself pages further. */
export const DIET_REVIEWS_EXPORT_MAX_ROWS = DIET_REVIEWS_PAGE_MAX * DIET_REVIEWS_EXPORT_MAX_PAGES;
export const DIET_REVIEWS_EXPORT_HEAD = [
  'diet_review_id',
  'status',
  'reasons',
  'product_id',
  'product_code',
  'product_name',
  'scope',
  'seller_id',
  'store_name',
  'opened_at',
  'decided_at',
  'reject_reason',
] as const;
const KEYS = [...DIET_REVIEW_FILTER_KEYS, 'sort', 'direction', 'format'] as const;
const CHUNK = 500;

export interface AdminDietReviewsExportDependencies {
  /** The list's own use case: its gate, filters and order are the list's. */
  readonly dietReviewsList: AdminDietReviewsList;
  readonly sheetWriter: SheetWriter;
  readonly clock: Clock;
}

export interface AdminDietReviewsExportOutput {
  readonly filename: string;
  readonly contentType: string;
  readonly chunks: AsyncIterable<string | Uint8Array>;
}

export type AdminDietReviewsExportFailure =
  | AccessDenied
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'batch.too-large'; readonly max: number }
  | ValidationFailure;

type Cell = string | number;

/**
 * `catalog.admin-diet-reviews-export` (diet and allergen DA3): the rows the Diet review list shows
 * for the same filters and order, as CSV (default) or XLSX, read through the list's own use case
 * page by page, so filter, order and access rule cannot drift. More than
 * {@link DIET_REVIEWS_EXPORT_MAX_ROWS} rows is refused whole as `batch.too-large`; a `q` whose
 * store names matched more stores than can be searched is `validation.failed` (`q`, `too-broad`).
 * Ids, codes and names only: never a food value, never the note. CSV cells a spreadsheet would run
 * as a formula get a leading quote; XLSX cells are strings. Rule: `catalog.product.view` and the
 * admin population.
 */
export class AdminDietReviewsExport extends UseCase<
  Record<string, unknown>,
  AdminDietReviewsExportOutput,
  AdminDietReviewsExportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.admin-diet-reviews-export',
    rule: { kind: 'permissions', allOf: [CATALOG_PRODUCT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminDietReviewsExportDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<AdminDietReviewsExportOutput, AdminDietReviewsExportFailure>> {
    if (context.actor.kind !== 'authenticated' || context.actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      return invalid('query', 'type');
    }
    const unknownKey = Object.keys(input).find((key) => !(KEYS as readonly string[]).includes(key));
    if (unknownKey !== undefined) return invalid(unknownKey, 'unknown');
    const format = input['format'] ?? 'csv';
    if (format !== 'csv' && format !== 'xlsx') return invalid('format', 'value');
    if (
      input['sort'] !== undefined &&
      !(DIET_REVIEWS_SORTS as readonly unknown[]).includes(input['sort'])
    ) {
      return invalid('sort', 'value');
    }
    const { format: _format, ...filters } = input;
    void _format;

    const rows: AdminDietReviewRow[] = [];
    for (let page = 1; ; page += 1) {
      const read = await this.deps.dietReviewsList.execute(context, {
        ...filters,
        page,
        pageSize: DIET_REVIEWS_PAGE_MAX,
        paging: 'prev-next',
      });
      if (!read.ok) return read;
      if (read.value.searchCapped) {
        return err({ code: 'validation.failed', fields: [{ path: 'q', code: 'too-broad' }] });
      }
      rows.push(...read.value.items);
      if (!read.value.hasNext) break;
      if (page >= DIET_REVIEWS_EXPORT_MAX_PAGES) {
        return err({ code: 'batch.too-large', max: DIET_REVIEWS_EXPORT_MAX_ROWS });
      }
    }
    const day = this.deps.clock.now().toString().slice(0, 10);
    const table: Cell[][] = [[...DIET_REVIEWS_EXPORT_HEAD], ...rows.map(rowOf)];
    if (format === 'xlsx') {
      return ok({
        filename: `diet-reviews-${day}.xlsx`,
        contentType: XLSX_CONTENT_TYPE,
        chunks: this.deps.sheetWriter.xlsx('Diet reviews', textRows(table)),
      });
    }
    return ok({
      filename: `diet-reviews-${day}.csv`,
      contentType: 'text/csv; charset=utf-8',
      chunks: csvChunks(table),
    });
  }
}

function rowOf(row: AdminDietReviewRow): Cell[] {
  return [
    row.id,
    row.status,
    row.reasons.join('; '),
    row.productId,
    row.productCode ?? '',
    row.productName ?? '',
    row.scope,
    row.sellerId ?? '',
    row.storeName ?? '',
    row.openedAt,
    row.decidedAt ?? '',
    row.rejectReason ?? '',
  ];
}

async function* csvChunks(table: readonly (readonly Cell[])[]): AsyncGenerator<string> {
  await Promise.resolve();
  for (let start = 0; start < table.length; start += CHUNK) {
    const text = table
      .slice(start, start + CHUNK)
      .map((row) => csvLine(row))
      .join('');
    yield start === 0 ? CSV_BOM + text : text;
  }
}

async function* textRows(table: readonly (readonly Cell[])[]): AsyncGenerator<readonly string[]> {
  await Promise.resolve();
  for (const row of table) yield row.map((cell) => String(cell));
}
