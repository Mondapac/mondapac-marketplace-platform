import { MAX_LIST_PAGE } from '../../../../platform/list-query';
import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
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
import { closedInput, invalid, type ValidationFailure } from '../brands/brand-views';
import {
  nameKeyOf,
  UNLINKED_BATCH_MAX,
  UNLINKED_FILTER_KEYS,
  UNLINKED_PAGE_DEFAULT,
  UNLINKED_PAGE_MAX,
  UNLINKED_SORTS,
  unlinkedFilterOf,
  type UnlinkedNameGroup,
} from '../brands/unlinked-names';
import { readCatalogListInput } from '../lists/catalog-list-input';
import type { UnlinkedBrandNamesStore } from '../ports/unlinked-brand-names.store';
import {
  closestOf,
  readUnlinkedGroups,
  type ClosestBrand,
} from './unlinked-brand-names-list.use-case';

/** Names one export may hold; more is refused whole and the admin narrows the filter. */
export const UNLINKED_EXPORT_MAX_ROWS = LIST_EXPORT_MAX_ROWS;
/** The optional columns, in the order the column picker may name them. */
export const UNLINKED_EXPORT_COLUMNS = ['nameKey', 'ignored'] as const;
export type UnlinkedExportColumn = (typeof UNLINKED_EXPORT_COLUMNS)[number];
/** Names per closest-brand lookup and per chunk of the file. */
const CHUNK = 500;

const OWN_KEYS = ['format', 'columns', 'ids'] as const;
const READ_KEYS = ['q', 'sort', 'direction'] as const;

export const UNLINKED_EXPORT_HEADERS: Readonly<
  Record<UnlinkedExportColumn | 'name' | 'spellings' | 'products' | 'sellers' | 'closest', string>
> = Object.freeze({
  name: 'Name as typed',
  spellings: 'Other spellings',
  products: 'Products',
  sellers: 'Sellers',
  closest: 'Closest brand',
  nameKey: 'Name key',
  ignored: 'Ignored at',
});

export interface UnlinkedBrandNamesExportInput {
  readonly format?: unknown;
  readonly columns?: unknown;
  /** Comma-separated name keys (the selected rows); without it the list's filter picks them. */
  readonly ids?: unknown;
  readonly [selectorKey: string]: unknown;
}

export type UnlinkedBrandNamesExportFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'batch.too-large'; readonly max: number; readonly total?: number }
  | ValidationFailure;

export interface UnlinkedBrandNamesExportDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly unlinkedNames: UnlinkedBrandNamesStore;
  readonly sheetWriter: SheetWriter;
  readonly clock: Clock;
}

/**
 * `brand.unlinked-names-export` (brands v2 phase 3, the Unlinked names super list's export): the
 * rows as a CSV (default) or XLSX file. Name as typed, other spellings, products, sellers and the
 * closest brand are always there; `columns` adds `nameKey` and `ignored`. The rows are the
 * selected `ids` (name keys, at most {@link UNLINKED_BATCH_MAX}, in the list's order) or every row
 * the list's filter matches (`view`, `onlyFromSeveralSellers`, `q`, `sort`, `direction`), at most
 * {@link UNLINKED_EXPORT_MAX_ROWS} (more is `batch.too-large` with the total). Rule: the key
 * `catalog.brand.read` and the admin population, as the list. One read-only unit before the first
 * byte; the shared writer neutralises cells a spreadsheet would run as a formula.
 */
export class UnlinkedBrandNamesExport extends UseCase<
  UnlinkedBrandNamesExportInput,
  ExportFile,
  UnlinkedBrandNamesExportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.unlinked-brand-names-export',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_READ.key] },
  };

  readonly #logger = new Logger('UnlinkedBrandNamesExport');

  constructor(
    gate: UseCaseGate,
    private readonly deps: UnlinkedBrandNamesExportDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: UnlinkedBrandNamesExportInput,
  ): Promise<Result<ExportFile, UnlinkedBrandNamesExportFailure>> {
    const result = await this.#export(context, input);
    this.#logger.log({
      msg: 'catalog.unlinked-brand-names-export',
      code: result.ok ? 'exported' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #export(
    context: CallContext,
    input: UnlinkedBrandNamesExportInput,
  ): Promise<Result<ExportFile, UnlinkedBrandNamesExportFailure>> {
    if (context.actor.kind !== 'authenticated' || context.actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const body = closedInput(input, [...OWN_KEYS, ...UNLINKED_FILTER_KEYS, ...READ_KEYS]);
    if (!body.ok) return body;
    const format = parseExportFormat(body.value['format']);
    if (!format.ok) return format;
    const columns = parseExportColumns(body.value['columns'], UNLINKED_EXPORT_COLUMNS);
    if (!columns.ok) return columns;
    const read = readCatalogListInput(
      Object.fromEntries(
        READ_KEYS.filter((key) => body.value[key] !== undefined).map((key) => [
          key,
          body.value[key],
        ]),
      ),
      {
        sorts: UNLINKED_SORTS,
        defaultSort: 'products',
        defaultDirection: (sort) => (sort === 'name' ? 'asc' : 'desc'),
        pageDefault: UNLINKED_PAGE_DEFAULT,
        pageMax: UNLINKED_PAGE_MAX,
        maxPage: MAX_LIST_PAGE,
        cursorIdOf: () => null,
      },
    );
    if (!read.ok) return read;
    if (read.value.mode !== 'page') return invalid('query', 'type');
    const filter = unlinkedFilterOf(body.value, read.value.q);
    if (!filter.ok) return filter;
    const { paged } = read.value;

    const rawIds = body.value['ids'];
    let keys: readonly string[] | null = null;
    if (rawIds !== undefined && rawIds !== '') {
      if (typeof rawIds !== 'string') return invalid('ids', 'type');
      const listed = parseExportIds(rawIds, UNLINKED_BATCH_MAX, nameKeyOf);
      if (!listed.ok) return listed;
      keys = listed.value;
    }

    const { unlinkedNames } = this.deps;
    const unit = await this.deps.unitOfWork.run(
      context.market,
      async (): Promise<
        Result<
          {
            groups: readonly UnlinkedNameGroup[];
            closest: ReadonlyMap<string, ClosestBrand>;
            size: Result<true, { code: 'batch.too-large'; max: number; total?: number }>;
          },
          never
        >
      > => {
        const found = await readUnlinkedGroups(
          unlinkedNames,
          context,
          // Picked rows are exported whatever the view and the switch say.
          keys === null
            ? filter.value
            : { view: filter.value.view, q: null, onlyFromSeveralSellers: false },
          paged.sort,
          paged.direction,
        );
        const groups =
          keys === null
            ? found.groups
            : found.groups.filter((group) => keys.includes(group.nameKey));
        const closest = new Map<string, ClosestBrand>();
        const size: Result<true, { code: 'batch.too-large'; max: number; total?: number }> =
          checkExportSize(groups.length, groups.length);
        if (!size.ok) return ok({ groups, closest, size });
        for (let start = 0; start < groups.length; start += CHUNK) {
          const part = await closestOf(unlinkedNames, context, groups.slice(start, start + CHUNK));
          for (const [key, brand] of part) closest.set(key, brand);
        }
        return ok({ groups, closest, size });
      },
      { readOnly: true },
    );
    if (!unit.ok) return err({ code: 'access.unavailable' });
    if (!unit.value.size.ok) return unit.value.size;
    const { groups, closest } = unit.value;
    return ok(
      buildExportFile({
        format: format.value,
        baseName: 'unlinked-brand-names',
        sheetName: 'Unlinked names',
        day: this.deps.clock.now().toString().slice(0, 10),
        groups: groupsOf(groups, closest, columns.value),
        sheetWriter: this.deps.sheetWriter,
      }),
    );
  }
}

function* rowGroups(
  rows: readonly UnlinkedNameGroup[],
  closest: ReadonlyMap<string, ClosestBrand>,
  columns: readonly UnlinkedExportColumn[],
): Generator<readonly (readonly ExportCell[])[]> {
  yield [
    [
      UNLINKED_EXPORT_HEADERS.name,
      UNLINKED_EXPORT_HEADERS.spellings,
      UNLINKED_EXPORT_HEADERS.products,
      UNLINKED_EXPORT_HEADERS.sellers,
      UNLINKED_EXPORT_HEADERS.closest,
      ...columns.map((column) => UNLINKED_EXPORT_HEADERS[column]),
    ],
  ];
  for (let start = 0; start < rows.length; start += CHUNK) {
    yield rows.slice(start, start + CHUNK).map((row) => [
      row.name,
      row.spellings
        .slice(1)
        .map((spelling) => spelling.text)
        .join('; '),
      row.productCount,
      row.sellerCount,
      closest.get(row.nameKey)?.name ?? '',
      ...columns.map((column) => (column === 'nameKey' ? row.nameKey : (row.ignoredAt ?? ''))),
    ]);
  }
}

function groupsOf(
  rows: readonly UnlinkedNameGroup[],
  closest: ReadonlyMap<string, ClosestBrand>,
  columns: readonly UnlinkedExportColumn[],
): AsyncIterable<readonly (readonly ExportCell[])[]> {
  return {
    [Symbol.asyncIterator]: () => {
      const groups = rowGroups(rows, closest, columns);
      return {
        next: () => Promise.resolve(groups.next()),
        return: () => Promise.resolve(groups.return(undefined)),
      };
    },
  };
}
