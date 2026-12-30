import { createHash } from 'node:crypto';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator } from '@mondapac/shared-kernel';
import { CSV_BOM } from '@mondapac/platform-import';
import { fileCsvLine, type WorkbookWriter } from '../../../platform/list-export';
import {
  ObjectStoreUnavailableError,
  type ObjectStore,
} from '../../../platform/storage/object-store';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { storedZip } from '../../../platform/xlsx-import/stored-zip';
import { monthEndWindow, type MonthEndMonth } from '../domain/month-end';
import { creditTies, sellerBalances } from '../domain/month-end-books';
import { monthEndChanges, monthEndFigures } from '../domain/month-end-figures';
import { monthEndReadme, monthEndTables, type MonthEndTable } from './month-end-files';
import { MONTH_END_MAX_ROWS, type MonthEndPackage } from '../domain/month-end-package';
import type { BackfillProgressStore } from './ports/backfill-progress-store';
import type { MarketZone } from './ports/market-zone';
import type { MonthEndReader } from './ports/month-end-reader';
import type { MonthEndSources } from './ports/month-end-sources';
import type { MonthEndOutcome, MonthEndStore } from './ports/month-end-store';
import { OWN_TAX_BACKFILL_KINDS } from './ports/own-tax-reader';

// Builds one month end package (accounting 3.2; docs/modules/reporting/notes.md): reads the books, checks
// that they add up, and writes the file. Whatever is missing or does not add up is a refusal, never a
// package with a gap.

export const sha256 = (value: string | Uint8Array) =>
  createHash('sha256').update(value).digest('hex');

export interface MonthEndDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly store: MonthEndStore;
  readonly reader: MonthEndReader;
  readonly sources: MonthEndSources;
  readonly progress: BackfillProgressStore;
  readonly zone: MarketZone;
  readonly objectStore: ObjectStore;
  readonly workbook: WorkbookWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/** Where the files of a Market are. A key is never used twice: the store never replaces a file. */
export const monthEndPrefix = (marketId: string): string => `reporting/month-end/${marketId}`;

/** The newest version of a month's requests, whose file may be gone. */
export const latestVersion = (requests: readonly MonthEndPackage[]): MonthEndPackage | null =>
  requests.reduce<MonthEndPackage | null>(
    (latest, one) => (one.version !== null && one.version > (latest?.version ?? 0) ? one : latest),
    null,
  );

async function zipOf(
  tables: readonly MonthEndTable[],
  readme: string,
  workbookName: string,
  workbook: WorkbookWriter,
): Promise<Buffer> {
  const text = (value: string) => Buffer.from(value, 'utf8');
  return storedZip([
    { name: 'README.txt', data: text(readme) },
    { name: workbookName, data: await workbook.xlsx(tables) },
    ...tables.map(({ name, rows }) => ({
      name: `csv/${name}.csv`,
      data: text(CSV_BOM + rows.map(fileCsvLine).join('')),
    })),
  ]);
}

/** Whether the file of a version is still the one that was saved. */
async function fileOf(
  objectStore: ObjectStore,
  { file, purgedAt }: MonthEndPackage,
): Promise<'good' | 'gone' | 'unavailable'> {
  if (file === null || purgedAt !== null) return 'gone';
  try {
    const bytes = await objectStore.get(file.objectKey);
    return bytes !== null && sha256(bytes) === file.sha256 ? 'good' : 'gone';
  } catch (error) {
    if (error instanceof ObjectStoreUnavailableError) return 'unavailable';
    throw error;
  }
}

/** Reads, checks and writes the package of the month. Throws when a read fails. */
export async function buildMonthEnd(
  deps: MonthEndDependencies,
  context: CallContext,
  month: MonthEndMonth,
): Promise<MonthEndOutcome> {
  const { unitOfWork, reader, sources, progress, store, clock } = deps;
  const { market } = context;
  const zone = deps.zone.zoneOf(market);
  const window = monthEndWindow(month, zone);
  const days = { from: window.firstDay, to: window.lastDay };

  // Everything else is read after this instant, so what is newer than it may be missing, never older.
  const madeAt = clock.now();
  const own = await unitOfWork.run(
    market,
    async () =>
      ok({
        history: await progress.historyOf(market, OWN_TAX_BACKFILL_KINDS),
        facts: await reader.books(market, days),
        previous: latestVersion(await store.ofMonths(market, month, month)),
      }),
    { readOnly: true },
  );
  if (!own.ok) throw new Error('month end: the read of the facts was refused');
  const { history, facts, previous } = own.value;
  if (history !== 'complete') return { state: 'failed', failure: 'history-not-ready' };
  const sellers = await sources.sellerBooks(context, window, zone);
  if (facts === null || sellers === null) return { state: 'failed', failure: 'too-large' };
  const credit = await sources.credit(context, window, zone);

  const balances = sellerBalances(sellers);
  if (balances === null || !creditTies(credit)) return { state: 'failed', failure: 'not-tied' };
  const books = { ...facts, month, currency: deps.zone.currencyOf(market), sellers, credit };
  const checks = await sources.checks(context, window);
  const figures = monthEndFigures(books, balances, checks, sha256);
  if (previous?.figures?.digest === figures.digest) {
    // Without its file an old version is no help: then the month is made again.
    const kept = await fileOf(deps.objectStore, previous);
    if (kept === 'unavailable') return { state: 'failed', failure: 'storage-unavailable' };
    if (kept === 'good') return { state: 'unchanged' };
  }

  const version = (previous?.version ?? 0) + 1;
  const tables = monthEndTables({
    books,
    balances,
    figures,
    checks: checks.rows,
    openDifferences: checks.openDifferences,
    storeNames: await sources.storeNames(context, [
      ...new Set(balances.map(({ sellerId }) => sellerId)),
    ]),
    version,
    changes: previous?.figures == null ? null : monthEndChanges(previous.figures, figures),
  });
  // The workbook is made in memory: a month with more rows gets no package before it takes the worker down.
  if (tables.reduce((sum, { rows }) => sum + rows.length, 0) > MONTH_END_MAX_ROWS) {
    return { state: 'failed', failure: 'too-large' };
  }
  const readme = monthEndReadme({
    ...window,
    ...{ marketId: market.marketId, zone, version, madeAt, incomplete: figures.incomplete },
  });
  const bytes = await zipOf(tables, readme, `month-end-${month}-v${version}.xlsx`, deps.workbook);
  const objectKey = `${monthEndPrefix(market.marketId)}/${month}/${deps.ids.next()}`;
  try {
    await deps.objectStore.put(objectKey, bytes);
  } catch (error) {
    if (error instanceof ObjectStoreUnavailableError) {
      return { state: 'failed', failure: 'storage-unavailable' };
    }
    throw error;
  }
  return {
    state: 'ready',
    version,
    figures,
    file: {
      objectKey,
      bytes: bytes.length,
      sha256: sha256(bytes),
    },
  };
}
