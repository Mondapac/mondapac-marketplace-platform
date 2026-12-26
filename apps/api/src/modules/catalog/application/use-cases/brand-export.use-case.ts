import { MAX_LIST_PAGE } from '../../../../platform/list-query';
import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  buildExportFile,
  checkExportSize,
  LIST_EXPORT_MAX_ROWS,
  parseExportColumns,
  parseExportFormat,
  parseExportIds,
  type ExportCell,
  type ExportFile,
  type SheetWriter,
} from '../../../../platform/list-export';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_READ } from '../../contracts/permissions';
import type { BrandState, BrandStatus } from '../../domain/brand';
import type { BrandSpellings } from '../../domain/brand-similarity';
import {
  proposalsAmong,
  similarBrandsAmong,
  similarSummaryOf,
  spellingsToCompare,
} from '../brands/brand-similar';
import { brandTranslationCounts } from '../brands/brand-texts';
import {
  BRAND_FILTER_KEYS,
  BRAND_PAGE_DEFAULT,
  BRAND_PAGE_MAX,
  brandIdOf,
  brandListFilterOf,
  closedInput,
  invalid,
  type ValidationFailure,
} from '../brands/brand-views';
import { readCatalogListInput } from '../lists/catalog-list-input';
import { BRAND_SORTS, type BrandReader, type BrandTextMark } from '../ports/brand.reader';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';

export { EXPORT_FORMATS } from '../../../../platform/list-export';

/** Brands one export may hold; more is refused whole and the admin narrows the filter. */
export const BRAND_EXPORT_MAX_ROWS = LIST_EXPORT_MAX_ROWS;
/** The most selected brands one export names (`ids`), the bulk limit of the super lists. */
export const BRAND_EXPORT_MAX_IDS = 200;
/** The most proposals one export compares for `similar`: two full pages of the list. */
export const BRAND_EXPORT_MAX_PROPOSALS = 200;
/** The optional columns, in the order the column picker may name them. */
export const BRAND_EXPORT_COLUMNS = [
  'id',
  'created',
  'summary',
  'translations',
  'similar',
] as const;
export type BrandExportColumn = (typeof BRAND_EXPORT_COLUMNS)[number];
/** Brands written per chunk while the file streams. */
const CHUNK = 500;

const OWN_KEYS = ['format', 'columns', 'ids'] as const;
const READ_KEYS = ['q', 'search', 'sort', 'direction'] as const;
const SELECTOR_KEYS = [...BRAND_FILTER_KEYS, ...READ_KEYS] as const;

export const BRAND_EXPORT_HEADERS: Readonly<
  Record<BrandExportColumn | 'name' | 'slug' | 'status' | 'origin' | 'updated', string>
> = Object.freeze({
  name: 'Brand',
  slug: 'Slug',
  status: 'Status',
  origin: 'Origin country',
  updated: 'Last changed',
  id: 'Brand id',
  created: 'Created',
  summary: 'Summary',
  translations: 'Translations',
  similar: 'Similar',
});

const STATUS_LABELS: Readonly<Record<BrandStatus, string>> = Object.freeze({
  draft: 'Draft',
  active: 'Active',
  archived: 'Archived',
});

export interface BrandExportInput {
  readonly format?: unknown;
  /** Comma-separated optional columns, in the order shown. */
  readonly columns?: unknown;
  /** Comma-separated brand ids (the selected rows); without it the list's filter picks them. */
  readonly ids?: unknown;
  readonly [selectorKey: string]: unknown;
}

export type BrandExportOutput = ExportFile;

export type BrandExportFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'brand.not-found' }
  | { readonly code: 'batch.too-large'; readonly max: number; readonly total?: number }
  | ValidationFailure;

export interface BrandExportDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brandReader: BrandReader;
  readonly sheetWriter: SheetWriter;
  readonly clock: Clock;
  readonly policy: Pick<CatalogMarketPolicy, 'locales'>;
}

/**
 * `brand.export` (catalog brand package, super list 8; the products export pattern): the brands of
 * the admin Brands list as a CSV (default) or XLSX file. Brand, slug, status, origin country and
 * last change are always there; `columns` adds `id`, `created`, `summary`, `translations`
 * ("2 of 3", as the list counts them) and `similar` ("Fuji Foods +1", for proposals only) in the
 * order given. The brands are the selected `ids` (at most {@link BRAND_EXPORT_MAX_IDS}, in the order given; an id
 * that is no brand refuses the whole request as `brand.not-found`) or every brand the list's
 * filter matches (`status`, `originCountry`, `createdFrom`, `createdTo`, `q` or its older name
 * `search`, `sort`, `direction`; the same reading
 * as `brand.list`), at most {@link BRAND_EXPORT_MAX_ROWS} (more is `batch.too-large` with the
 * total); with `similar`, at most {@link BRAND_EXPORT_MAX_PROPOSALS} of them may be proposals (more is
 * `batch.too-large` with that max and the number of proposals). Rule: the key `catalog.brand.read` and the admin population, as the list. One read-only
 * unit before the first byte; CSV text cells a spreadsheet would run as a formula get a leading
 * quote, XLSX cells are all string values (the shared export writer).
 */
export class BrandExport extends UseCase<BrandExportInput, BrandExportOutput, BrandExportFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.brand-export',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_READ.key] },
  };

  readonly #logger = new Logger('BrandExport');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandExportDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BrandExportInput,
  ): Promise<Result<BrandExportOutput, BrandExportFailure>> {
    const result = await this.#export(context, input);
    this.#logger.log({
      msg: 'catalog.brand-export',
      code: result.ok ? 'exported' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #export(
    context: CallContext,
    input: BrandExportInput,
  ): Promise<Result<BrandExportOutput, BrandExportFailure>> {
    if (context.actor.kind !== 'authenticated' || context.actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const body = closedInput(input, [...OWN_KEYS, ...SELECTOR_KEYS]);
    if (!body.ok) return body;
    const format = parseExportFormat(body.value['format']);
    if (!format.ok) return format;
    const columns = parseExportColumns(body.value['columns'], BRAND_EXPORT_COLUMNS);
    if (!columns.ok) return columns;
    // The filter is read even when ids pick the brands, so a malformed one is never ignored.
    const filtered = brandListFilterOf(body.value);
    if (!filtered.ok) return filtered;
    const read = readCatalogListInput(
      Object.fromEntries(
        READ_KEYS.filter((key) => body.value[key] !== undefined).map((key) => [
          key,
          body.value[key],
        ]),
      ),
      {
        sorts: BRAND_SORTS,
        defaultSort: 'name',
        defaultDirection: (sort) => (sort === 'name' ? 'asc' : 'desc'),
        pageDefault: BRAND_PAGE_DEFAULT,
        pageMax: BRAND_PAGE_MAX,
        maxPage: MAX_LIST_PAGE,
        cursorIdOf: () => null,
      },
    );
    if (!read.ok) return read;
    if (read.value.mode !== 'page') return invalid('query', 'type');
    const { paged, q } = read.value;

    const rawIds = body.value['ids'];
    let ids: readonly Id<'Brand'>[] | null = null;
    if (rawIds !== undefined && rawIds !== '') {
      if (typeof rawIds !== 'string') return invalid('ids', 'type');
      const listed = parseExportIds(rawIds, BRAND_EXPORT_MAX_IDS, (part) => {
        const parsed = brandIdOf(part, 'ids');
        return parsed.ok ? parsed.value : null;
      });
      if (!listed.ok) return listed;
      ids = listed.value;
    }

    const { deps } = this;
    const { market } = context;
    const filter = { ...filtered.value, search: q };
    const unit = await deps.unitOfWork.run(
      market,
      async (): Promise<Result<ExportRead, never>> => {
        const marksOf = async (rows: readonly BrandState[]): Promise<ExportRead['texts']> =>
          columns.value.includes('translations')
            ? deps.brandReader.textMarks(
                market,
                rows.map((row) => row.id),
              )
            : new Map();
        const spellingsOf = async (compared: ExportRead['compared']) =>
          compared.length > BRAND_EXPORT_MAX_PROPOSALS
            ? []
            : spellingsToCompare(deps.brandReader, market, compared);
        const comparedOf = (rows: readonly BrandState[]): ExportRead['compared'] =>
          columns.value.includes('similar') ? proposalsAmong(rows) : [];
        if (ids !== null) {
          const found = await deps.brandReader.byIds(market, ids);
          const byId = new Map(found.map((row) => [row.id as string, row]));
          const rows = ids.flatMap((id) => {
            const row = byId.get(id);
            return row === undefined ? [] : [row];
          });
          const compared = comparedOf(rows);
          return ok({
            rows,
            texts: await marksOf(rows),
            compared,
            spellings: await spellingsOf(compared),
            total: rows.length,
          });
        }
        const rows = await deps.brandReader.page(market, {
          ...filter,
          sort: paged.sort,
          direction: paged.direction,
          offset: 0,
          limit: BRAND_EXPORT_MAX_ROWS + 1,
        });
        // page and count share no snapshot (READ COMMITTED), so the batch.too-large total may be slightly off.
        const total =
          rows.length > BRAND_EXPORT_MAX_ROWS
            ? await deps.brandReader.count(market, filter)
            : rows.length;
        // A read that is refused as too large needs neither column.
        const compared = total > BRAND_EXPORT_MAX_ROWS ? [] : comparedOf(rows);
        return ok({
          rows,
          texts: total > BRAND_EXPORT_MAX_ROWS ? new Map() : await marksOf(rows),
          compared,
          spellings: await spellingsOf(compared),
          total,
        });
      },
      { readOnly: true },
    );
    if (!unit.ok) return err({ code: 'access.unavailable' });
    if (ids !== null && unit.value.rows.length !== ids.length) {
      return err({ code: 'brand.not-found' });
    }
    const size = checkExportSize(unit.value.rows.length, unit.value.total);
    if (!size.ok) return size;
    const { compared } = unit.value;
    if (compared.length > BRAND_EXPORT_MAX_PROPOSALS) {
      return err({
        code: 'batch.too-large',
        max: BRAND_EXPORT_MAX_PROPOSALS,
        total: compared.length,
      });
    }
    const similar = await similarBrandsAmong(unit.value.spellings, compared);
    if (similar.capped) this.#logger.warn({ msg: 'catalog.similar-brands-capped' });

    const writable = deps.policy.locales(market).supported;
    return ok(
      buildExportFile({
        format: format.value,
        baseName: 'brands',
        sheetName: 'Brands',
        day: deps.clock.now().toString().slice(0, 10),
        groups: groupsOf(unit.value.rows, columns.value, {
          translations: (row) => {
            const { done, total } = brandTranslationCounts(
              row,
              unit.value.texts.get(row.id) ?? [],
              writable,
            );
            return `${done} of ${total}`;
          },
          similar: (row) => {
            const summary = similarSummaryOf(similar.byBrand.get(row.id));
            if (summary === null) return '';
            return summary.others === 0 ? summary.name : `${summary.name} +${summary.others}`;
          },
        }),
        sheetWriter: deps.sheetWriter,
      }),
    );
  }
}

/** The brands of the file, with what the optional columns need when asked for. */
interface ExportRead {
  readonly rows: readonly BrandState[];
  readonly texts: ReadonlyMap<Id<'Brand'>, readonly BrandTextMark[]>;
  /** The proposals to compare for the `similar` column; none without it. */
  readonly compared: readonly BrandState[];
  readonly spellings: readonly BrandSpellings[];
  readonly total: number;
}

/** The cells that need more than the brand's own row. */
type ReadCells = Readonly<Record<'translations' | 'similar', (row: BrandState) => string>>;

/** The rows of the file, the header group first, then one group per {@link CHUNK} brands. */
function* rowGroups(
  rows: readonly BrandState[],
  columns: readonly BrandExportColumn[],
  cells: ReadCells,
): Generator<readonly (readonly ExportCell[])[]> {
  yield [
    [
      BRAND_EXPORT_HEADERS.name,
      BRAND_EXPORT_HEADERS.slug,
      BRAND_EXPORT_HEADERS.status,
      BRAND_EXPORT_HEADERS.origin,
      BRAND_EXPORT_HEADERS.updated,
      ...columns.map((column) => BRAND_EXPORT_HEADERS[column]),
    ],
  ];
  for (let start = 0; start < rows.length; start += CHUNK) {
    yield rows
      .slice(start, start + CHUNK)
      .map((row) => [
        row.name,
        row.slug,
        STATUS_LABELS[row.status],
        row.originCountry ?? '',
        row.updatedAt.toString(),
        ...columns.map((column) => cellOf(column, row, cells)),
      ]);
  }
}

/** The groups as the export writer reads them: one chunk of the file per group, lazily. */
function groupsOf(
  rows: readonly BrandState[],
  columns: readonly BrandExportColumn[],
  cells: ReadCells,
): AsyncIterable<readonly (readonly ExportCell[])[]> {
  return {
    [Symbol.asyncIterator]: () => {
      const groups = rowGroups(rows, columns, cells);
      return {
        next: () => Promise.resolve(groups.next()),
        return: () => Promise.resolve(groups.return(undefined)),
      };
    },
  };
}

function cellOf(column: BrandExportColumn, row: BrandState, cells: ReadCells): ExportCell {
  switch (column) {
    case 'id':
      return row.id;
    case 'created':
      return row.createdAt.toString();
    case 'summary':
      return row.summary ?? '';
    case 'translations':
    case 'similar':
      return cells[column](row);
  }
}
