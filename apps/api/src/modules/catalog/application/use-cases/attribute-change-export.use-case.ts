import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { XLSX_CONTENT_TYPE, type SheetWriter } from '../../../../platform/list-export/sheet-writer';
import { closedInput, invalid } from '../brands/brand-views';
import { attributeIdOf } from '../attributes/attribute-admin-views';
import { HISTORY_EXPORT_MAX_ROWS } from '../attributes/attribute-history-views';
import { CSV_BOM, csvLine } from '../products/products-csv';
import {
  type AttributeHistoryDependencies,
  type AttributeHistoryFailure,
  ACCESS,
  isAdmin,
  FILTER_KEYS,
  filterOf,
  collect,
  nameRows,
} from '../attributes/attribute-history-read';

export interface AttributeHistoryExportDependencies extends AttributeHistoryDependencies {
  readonly sheetWriter: SheetWriter;
  readonly clock: Clock;
}

// ---- 4. the export --------------------------------------------------------------------------

export const ATTRIBUTE_CHANGES_EXPORT_HEAD = [
  'revision',
  'at',
  'by',
  'source',
  'group',
  'change',
  'item',
  'locale',
  'before',
  'after',
] as const;
const CHUNK = 500;

export interface AttributeChangeExportOutput {
  readonly filename: string;
  readonly contentType: string;
  readonly chunks: AsyncIterable<string | Uint8Array>;
}

/**
 * `catalog.attribute-change-export`: the rows of the Changes view for the same filter as a
 * CSV (default) or XLSX file, newest revision first. More than {@link HISTORY_EXPORT_MAX_ROWS}
 * rows would be a partial file, so it is refused whole as `batch.too-large`. CSV text that a
 * spreadsheet would run as a formula gets a leading quote; XLSX cells are strings. Names are the
 * ones the list shows. Rule `catalog.attribute.view`, admin population.
 */
export class AttributeChangeExport extends UseCase<
  Record<string, unknown>,
  AttributeChangeExportOutput,
  AttributeHistoryFailure | { readonly code: 'batch.too-large'; readonly max: number }
> {
  static override readonly access: AccessDeclaration = {
    ...ACCESS,
    name: 'catalog.attribute-change-export',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AttributeHistoryExportDependencies,
  ) {
    super(gate);
  }

  readonly #logger = new Logger('AttributeChangeExport');

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<
    Result<
      AttributeChangeExportOutput,
      AttributeHistoryFailure | { readonly code: 'batch.too-large'; readonly max: number }
    >
  > {
    const result = await this.#export(context, input);
    this.#logger.log({
      msg: 'catalog.attribute-change-export',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #export(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<
    Result<
      AttributeChangeExportOutput,
      AttributeHistoryFailure | { readonly code: 'batch.too-large'; readonly max: number }
    >
  > {
    if (!isAdmin(context)) return err({ code: 'access.denied' });
    const body = closedInput(input, ['attributeId', ...FILTER_KEYS, 'format', 'sort', 'direction']);
    if (!body.ok) return body;
    const format = body.value['format'] ?? 'csv';
    if (format !== 'csv' && format !== 'xlsx') return invalid('format', 'value');
    const sort = body.value['sort'] ?? 'revision';
    if (sort !== 'revision') return invalid('sort', 'value');
    const direction = body.value['direction'] ?? 'desc';
    if (direction !== 'asc' && direction !== 'desc') return invalid('direction', 'value');
    const id = attributeIdOf(body.value['attributeId']);
    if (id === null) return err({ code: 'attribute.not-found' });
    const filter = filterOf(body.value);
    if (!filter.ok) return filter;
    const collected = await collect(
      this.deps,
      context.market,
      id,
      filter.value,
      null,
      HISTORY_EXPORT_MAX_ROWS,
      true,
    );
    if (!collected.ok) return collected;
    if (collected.value === null) return err({ code: 'attribute.not-found' });
    if (collected.value.next !== null) {
      return err({ code: 'batch.too-large', max: HISTORY_EXPORT_MAX_ROWS });
    }
    const ordered =
      direction === 'asc' ? [...collected.value.rows].reverse() : collected.value.rows;
    const rows = await nameRows(this.deps, context, { rows: ordered, next: null });
    if (!rows.ok) return rows;
    const table: (string | number)[][] = [
      [...ATTRIBUTE_CHANGES_EXPORT_HEAD],
      ...rows.value.map((row) => [
        row.revisionNo,
        row.at,
        row.by.displayName ?? (row.by.kind === 'system' ? 'System' : 'Admin'),
        row.source,
        row.group,
        row.label,
        row.item ?? '',
        row.locale ?? '',
        row.before,
        row.after,
      ]),
    ];
    const day = this.deps.clock.now().toString().slice(0, 10);
    if (format === 'xlsx') {
      return ok({
        filename: `attribute-changes-${day}.xlsx`,
        contentType: XLSX_CONTENT_TYPE,
        chunks: this.deps.sheetWriter.xlsx('Changes', textRows(table)),
      });
    }
    return ok({
      filename: `attribute-changes-${day}.csv`,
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
