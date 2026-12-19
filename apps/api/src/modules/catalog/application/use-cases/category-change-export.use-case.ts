import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { XLSX_CONTENT_TYPE, type SheetWriter } from '../../../../platform/list-export/sheet-writer';
import { closedInput, invalid } from '../brands/brand-views';
import { categoryIdOf } from '../categories/category-admin-views';
import {
  CATEGORY_HISTORY_ACCESS,
  categoryLoader,
  type CategoryHistoryDependencies,
  type CategoryHistoryFailure,
} from '../categories/category-history-read';
import {
  CHANGES_EXPORT_HEAD,
  FILTER_KEYS,
  collect,
  exportRowOf,
  filterOf,
  isAdmin,
  nameRows,
} from '../history/revision-history-read';
import { HISTORY_EXPORT_MAX_ROWS } from '../history/revision-history-views';
import { CSV_BOM, csvLine } from '../products/products-csv';

export interface CategoryHistoryExportDependencies extends CategoryHistoryDependencies {
  readonly sheetWriter: SheetWriter;
  readonly clock: Clock;
}

const CHUNK = 500;

type ExportFailure =
  CategoryHistoryFailure | { readonly code: 'batch.too-large'; readonly max: number };

export interface CategoryChangeExportOutput {
  readonly filename: string;
  readonly contentType: string;
  readonly chunks: AsyncIterable<string | Uint8Array>;
}

/**
 * `catalog.category-change-export`: the rows of a category's Changes view for the same filter as
 * a CSV (default) or XLSX file, newest revision first. More than {@link HISTORY_EXPORT_MAX_ROWS}
 * rows would be a partial file, so it is refused whole as `batch.too-large`. CSV text that a
 * spreadsheet would run as a formula gets a leading quote; XLSX cells are strings. Names are the
 * ones the list shows. Rule `catalog.category-tree.view`, admin population.
 */
export class CategoryChangeExport extends UseCase<
  Record<string, unknown>,
  CategoryChangeExportOutput,
  ExportFailure
> {
  static override readonly access: AccessDeclaration = {
    ...CATEGORY_HISTORY_ACCESS,
    name: 'catalog.category-change-export',
  };
  readonly #logger = new Logger('CategoryChangeExport');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CategoryHistoryExportDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<CategoryChangeExportOutput, ExportFailure>> {
    const result = await this.#export(context, input);
    this.#logger.log({
      msg: 'catalog.category-change-export',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #export(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<CategoryChangeExportOutput, ExportFailure>> {
    if (!isAdmin(context)) return err({ code: 'access.denied' });
    const body = closedInput(input, ['categoryId', ...FILTER_KEYS, 'format', 'sort', 'direction']);
    if (!body.ok) return body;
    const format = body.value['format'] ?? 'csv';
    if (format !== 'csv' && format !== 'xlsx') return invalid('format', 'value');
    const sort = body.value['sort'] ?? 'revision';
    if (sort !== 'revision') return invalid('sort', 'value');
    const direction = body.value['direction'] ?? 'desc';
    if (direction !== 'asc' && direction !== 'desc') return invalid('direction', 'value');
    const id = categoryIdOf(body.value['categoryId']);
    if (!id.ok) return id;
    const filter = filterOf(body.value);
    if (!filter.ok) return filter;
    const collected = await collect(
      this.deps.unitOfWork,
      context.market,
      categoryLoader(this.deps, context.market, id.value),
      filter.value,
      null,
      HISTORY_EXPORT_MAX_ROWS,
      true,
    );
    if (!collected.ok) return collected;
    if (collected.value === null) return err({ code: 'category.not-found' });
    if (collected.value.next !== null) {
      return err({ code: 'batch.too-large', max: HISTORY_EXPORT_MAX_ROWS });
    }
    const ordered =
      direction === 'asc' ? [...collected.value.rows].reverse() : collected.value.rows;
    const rows = await nameRows(this.deps.actors, context, { rows: ordered, next: null });
    if (!rows.ok) return rows;
    const table: (string | number)[][] = [[...CHANGES_EXPORT_HEAD], ...rows.value.map(exportRowOf)];
    const day = this.deps.clock.now().toString().slice(0, 10);
    if (format === 'xlsx') {
      return ok({
        filename: `category-changes-${day}.xlsx`,
        contentType: XLSX_CONTENT_TYPE,
        chunks: this.deps.sheetWriter.xlsx('Changes', textRows(table)),
      });
    }
    return ok({
      filename: `category-changes-${day}.csv`,
      contentType: 'text/csv; charset=utf-8',
      chunks: csvChunks(table),
    });
  }
}

async function* csvChunks(
  table: readonly (readonly (string | number)[])[],
): AsyncGenerator<string> {
  await Promise.resolve();
  for (let start = 0; start < table.length; start += CHUNK) {
    const text = table
      .slice(start, start + CHUNK)
      .map((row) => csvLine(row))
      .join('');
    yield start === 0 ? CSV_BOM + text : text;
  }
}

async function* textRows(
  table: readonly (readonly (string | number)[])[],
): AsyncGenerator<readonly string[]> {
  await Promise.resolve();
  for (const row of table) yield row.map((cell) => String(cell));
}
