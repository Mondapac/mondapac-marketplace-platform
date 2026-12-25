import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  guardCell,
  IMPORT_LIMITS,
  readImportFile,
  unguardCell,
  type FileRefusal,
} from '@mondapac/platform-import';
import { translatorNote } from '@mondapac/translation-kit';
import { TranslationsExported, TranslationsImported } from '../domain/audit';
import { supportedLanguage, type SupportedLanguage } from '../domain/supported-languages';
import {
  judgeSave,
  SITE_KINDS,
  type SaveProblem,
  type TranslationListStatus,
} from '../domain/translation';
import { adminAccountId, type FieldIssue } from './languages-flow';
import type { TranslationKeyRecord, TranslationRecord } from './ports/translation.repository';
import type { TranslationsDependencies } from './translations-dependencies';
import {
  CATALOGUE_BATCH_WINDOW_MS,
  writeText,
  type TranslationsFailure,
} from './translations-flow';

// The translator's XLSX file (ADR-0057 decision 9; language module design 6.1 and 9): the export
// of one language and the import of the file the translator sends back. The file is a plain table:
// one sheet named after the language, one row per active key, columns A to H below. The import
// reads only the language's sheet, with the shared hardened XLSX parser (zip limits, isolated
// worker, no formula, no macro), and saves each row through the same checks as a save in the list.

const logger = new Logger('TranslationsFileFlow');

/** The header of the file. Column F carries the language's English name instead of `Translation`. */
const HEADER_NUMBER = '#';
const HEADER_TYPE = 'Type';
const HEADER_KEY = 'Key';
const HEADER_ENGLISH = 'English';
const HEADER_NOTES = 'Notes';
const HEADER_FINGERPRINT = 'Fingerprint';
const HEADER_STATUS = 'Status';

/** Rows saved per unit of work: a long file is many short units, never one that holds locks for long. */
export const IMPORT_UNIT_ROWS = 200;
/** The refused rows the answer lists; the count is always whole. */
export const IMPORT_REPORT_ROWS = 200;
/** The longest base64 text of a file at the size limit, plus its padding. */
export const MAX_IMPORT_BASE64_LENGTH = Math.ceil((IMPORT_LIMITS.fileBytes * 4) / 3) + 4;

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export type TranslationFileFailure =
  | TranslationsFailure
  | FileRefusal
  /** The language's sheet lacks a required column or repeats one (`columns` names them). */
  | { readonly code: 'translations.columns-invalid'; readonly columns: readonly string[] };

const STATUS_LABEL: Readonly<Record<TranslationListStatus, string>> = {
  missing: 'Missing',
  draft: 'Draft',
  reviewed: 'Reviewed',
  'needs-approval': 'Needs approval',
  changed: 'Changed',
  obsolete: 'Obsolete',
};

// ---- shared checks -------------------------------------------------------------------------

function languageOf(
  deps: TranslationsDependencies,
  context: CallContext,
  value: unknown,
  fields: FieldIssue[],
): SupportedLanguage | null {
  const entry = supportedLanguage(value);
  if (entry === null || entry.code === deps.defaults.defaultLanguage(context.market)) {
    fields.push({ path: 'language', code: 'value' });
    return null;
  }
  return entry;
}

// ---- export --------------------------------------------------------------------------------

export interface ExportTranslationsInput {
  readonly language?: unknown;
}

export interface TranslationFile {
  readonly filename: string;
  readonly bytes: Uint8Array;
  readonly rows: number;
}

const dateOf = (instant: Temporal.Instant): string => instant.toString().slice(0, 10);

function readMeLines(
  language: SupportedLanguage,
  marketId: string,
  at: Temporal.Instant,
  release: number | null,
): readonly string[] {
  return [
    `Mondapac buyer site — text for translation (${language.englishName})`,
    `Market ${marketId} · exported ${dateOf(at)} (UTC)${release === null ? '' : ` · release ${release}`}`,
    `Write the translation in column F (${language.englishName}). Do not change the other columns. Leave a row empty if unsure: an empty row is skipped.`,
    'Keep everything in {curly braces} exactly as it is. Keep <tag>…</tag> pairs around the matching words.',
    `Plural rows ({count, plural, …}): write every plural form your language needs (${language.pluralCategories.join(', ')}).`,
    'Use Latin digits 0–9. Brand and product names stay in English.',
    'Column G (fingerprint) lets the platform refuse a row if the English changed after this file was made.',
    'Column H shows the status of the text when the file was made. It is information only and is ignored when the file is imported.',
    'A text with a claim word (a certification, an allergen or a dietary claim) and the legal pages need a second person to approve them after the import.',
  ];
}

/**
 * `languages.export-translations`: the translator's file of one language: every active key with
 * its English, a note for the translator, the text written so far and the fingerprint of the
 * English. Every cell is text, and a text that a spreadsheet would run as a formula is written
 * with a leading quote that the import takes off (design 9). Needs `languages.translation.edit`.
 */
export async function exportTranslations(
  deps: TranslationsDependencies,
  context: CallContext,
  input: ExportTranslationsInput,
): Promise<Result<TranslationFile, TranslationsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: FieldIssue[] = [];
  const language = languageOf(deps, context, input?.language, fields);
  if (language === null) return err({ code: 'validation.failed', fields });
  const now = deps.clock.now();

  const result = await deps.unitOfWork.run<
    {
      readonly rows: readonly (readonly string[])[];
      readonly release: number | null;
    },
    TranslationsFailure
  >(context.market, async () => {
    const added = await deps.languages.find(context.market, language.code);
    if (added === null) return err({ code: 'languages.not-found' });
    const [keys, texts, recorded] = await Promise.all([
      deps.translations.keys(context.market, SITE_KINDS),
      deps.translations.ofLanguage(context.market, language.code, SITE_KINDS),
      deps.translations.recordedRelease(context.market),
    ]);
    const byKey = new Map(texts.map((row) => [row.key, row]));
    const active = keys.filter((key) => key.state === 'active').sort(byKeyName);
    const rows: string[][] = [
      [
        HEADER_NUMBER,
        HEADER_TYPE,
        HEADER_KEY,
        HEADER_ENGLISH,
        HEADER_NOTES,
        language.englishName,
        HEADER_FINGERPRINT,
        HEADER_STATUS,
      ],
    ];
    active.forEach((key, index) => {
      const row = byKey.get(key.key);
      rows.push([
        String(index + 1),
        key.kind,
        key.key,
        guardCell(key.english),
        guardCell(translatorNote(key.english)),
        row === undefined || row.status === 'obsolete' ? '' : guardCell(row.text),
        key.fingerprint,
        STATUS_LABEL[row === undefined ? 'missing' : row.status],
      ]);
    });
    await deps.audit.record(
      context,
      TranslationsExported.entry(added.id, {
        after: { language: language.code as never, rows: active.length },
      }),
    );
    return ok({ rows, release: recorded?.release ?? null });
  });
  if (!result.ok) {
    logOutcome(context, 'export', language.code, result.error.code);
    return result;
  }
  const bytes = await deps.workbook.build({
    languageName: language.englishName,
    rightToLeft: language.direction === 'rtl',
    rows: result.value.rows,
    readMe: readMeLines(language, context.market.marketId, now, result.value.release),
  });
  logOutcome(context, 'export', language.code, 'done');
  return ok({
    filename: `mondapac-translations-${language.code}-${context.market.marketId}-${dateOf(now)}.xlsx`,
    bytes,
    rows: result.value.rows.length - 1,
  });
}

const byKeyName = (a: TranslationKeyRecord, b: TranslationKeyRecord): number =>
  a.key < b.key ? -1 : a.key > b.key ? 1 : 0;

// ---- import --------------------------------------------------------------------------------

export interface ImportTranslationsInput {
  readonly language?: unknown;
  /** The file, base64. */
  readonly data?: unknown;
  /** Save every row as a Draft: nothing reaches buyers or waits for a second person. */
  readonly asDraft?: unknown;
  /** Read and check only: the answer says what would happen, nothing is written. */
  readonly dryRun?: unknown;
}

export type ImportRowRefusal =
  /** The key is not an active key of this release. */
  | 'unknown-key'
  /** The English of the key changed after the file was made (column G no longer matches). */
  | 'english-changed'
  /** The same key is in the file twice; the first row is the one that counts. */
  | 'duplicate-key'
  /** The key or the fingerprint cell is empty. */
  | 'incomplete-row'
  /** A check refused the text (placeholders, plural forms, tags, characters, claim word). */
  | 'rejected'
  /** Someone saved the text while the file was being imported. */
  | 'conflict';

export interface ImportRefusedRow {
  readonly rowNumber: number;
  /** Empty when the row has no key. */
  readonly key: string;
  readonly code: ImportRowRefusal;
  /** Why the checks refused the text: codes and names, never the text. */
  readonly problems?: readonly SaveProblem[];
}

export interface TranslationImportReport {
  readonly language: string;
  readonly dryRun: boolean;
  readonly asDraft: boolean;
  /** Data rows of the sheet that were not blank. */
  readonly rowsRead: number;
  /** Texts saved as Reviewed: buyers see them. */
  readonly reviewed: number;
  /** Texts saved as Needs approval (a claim word or a legal page): they wait for a second person. */
  readonly needsApproval: number;
  /** Texts saved as Draft (the import was asked to). */
  readonly drafts: number;
  /** Rows whose text is the one already saved. */
  readonly unchanged: number;
  /** Rows with no translation written in them. */
  readonly empty: number;
  readonly refused: number;
  /** The first refused rows, at most {@link IMPORT_REPORT_ROWS}. */
  readonly refusedRows: readonly ImportRefusedRow[];
}

interface Columns {
  readonly key: number;
  readonly fingerprint: number;
  readonly text: number;
}

/** The columns the import needs, found by their header names; a missing or repeated one is refused. */
function columnsOf(
  header: readonly string[],
  language: SupportedLanguage,
): Result<Columns, TranslationFileFailure> {
  const wanted = [HEADER_KEY, HEADER_FINGERPRINT, language.englishName];
  const found = wanted.map((name) => header.map((cell) => cell.trim()).indexOf(name));
  const repeated = wanted.filter(
    (name) => header.filter((cell) => cell.trim() === name).length > 1,
  );
  const missing = wanted.filter((_, index) => found[index] === -1);
  if (missing.length > 0 || repeated.length > 0) {
    return err({
      code: 'translations.columns-invalid',
      columns: [...new Set([...missing, ...repeated])],
    });
  }
  return ok({ key: found[0] as number, fingerprint: found[1] as number, text: found[2] as number });
}

interface Pending {
  readonly rowNumber: number;
  readonly key: TranslationKeyRecord;
  readonly text: string;
}

/**
 * `languages.import-translations`: applies the translator's file to one language. The file is read
 * with the shared hardened XLSX parser (size, zip bomb, macro, formula and row limits, in an
 * isolated worker) and only the sheet named after the language. Each row is then judged: no
 * translation written is skipped; a key that is not active, a fingerprint that no longer matches
 * the English (the English changed after the file was made), a repeated key or a text the checks
 * refuse is refused and listed; a text equal to the one saved is left alone; every other row is
 * saved as a save in the list would be (Reviewed at once, or Needs approval when it has a claim
 * word or belongs to a legal page, or Draft with `asDraft`). With `dryRun` nothing is written.
 * Needs `languages.translation.edit`; refused in an acting-as session. The answer holds counts and
 * the first refused rows with key and reason: never a text.
 */
export async function importTranslations(
  deps: TranslationsDependencies,
  context: CallContext,
  input: ImportTranslationsInput,
): Promise<Result<TranslationImportReport, TranslationFileFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: FieldIssue[] = [];
  const language = languageOf(deps, context, input?.language, fields);
  if (input?.asDraft !== undefined && typeof input.asDraft !== 'boolean') {
    fields.push({ path: 'asDraft', code: 'type' });
  }
  if (input?.dryRun !== undefined && typeof input.dryRun !== 'boolean') {
    fields.push({ path: 'dryRun', code: 'type' });
  }
  const data = input?.data;
  if (typeof data !== 'string' || data.length === 0)
    fields.push({ path: 'data', code: 'required' });
  else if (data.length > MAX_IMPORT_BASE64_LENGTH) {
    return err({ code: 'file.too-large', maxBytes: IMPORT_LIMITS.fileBytes });
  } else if (data.length % 4 !== 0 || !BASE64.test(data)) {
    fields.push({ path: 'data', code: 'format' });
  }
  if (fields.length > 0 || language === null || typeof data !== 'string') {
    return err({ code: 'validation.failed', fields });
  }
  const asDraft = input.asDraft === true;
  const dryRun = input.dryRun === true;

  const result = await run(deps, context, adminId, language, Buffer.from(data, 'base64'), {
    asDraft,
    dryRun,
  });
  logOutcome(
    context,
    dryRun ? 'import-check' : 'import',
    language.code,
    result.ok ? 'done' : result.error.code,
  );
  return result;
}

async function run(
  deps: TranslationsDependencies,
  context: CallContext,
  adminId: Id<'Account'>,
  language: SupportedLanguage,
  bytes: Uint8Array,
  options: { readonly asDraft: boolean; readonly dryRun: boolean },
): Promise<Result<TranslationImportReport, TranslationFileFailure>> {
  const { market } = context;
  // The language must be added to the Market, whatever the file holds. The keys are read in the
  // same read-only unit: a repository is reached only inside a unit of work.
  const added = await deps.unitOfWork.run<
    { readonly id: Id<'MarketLanguage'>; readonly keys: readonly TranslationKeyRecord[] },
    TranslationsFailure
  >(
    market,
    async () => {
      const row = await deps.languages.find(market, language.code);
      if (row === null) return err({ code: 'languages.not-found' });
      return ok({ id: row.id, keys: await deps.translations.keys(market, SITE_KINDS) });
    },
    { readOnly: true },
  );
  if (!added.ok) return added;

  const table = await readImportFile(bytes, IMPORT_LIMITS, [deps.fileParser], {
    sheet: language.englishName,
  });
  if (!table.ok) return table;
  const columns = columnsOf(table.value.header, language);
  if (!columns.ok) return columns;

  const keys = new Map(added.value.keys.map((key) => [key.key, key]));
  const seen = new Set<string>();
  const refusedRows: ImportRefusedRow[] = [];
  const counts = {
    reviewed: 0,
    needsApproval: 0,
    drafts: 0,
    unchanged: 0,
    empty: 0,
    refused: 0,
  };
  let rowsRead = 0;
  const refuse = (row: ImportRefusedRow): void => {
    counts.refused += 1;
    if (refusedRows.length < IMPORT_REPORT_ROWS) refusedRows.push(row);
  };
  const tally = (status: string): void => {
    if (status === 'reviewed') counts.reviewed += 1;
    else if (status === 'needs-approval') counts.needsApproval += 1;
    else counts.drafts += 1;
  };

  // The file is judged row by row in file order; the rows to save wait for their unit.
  const pending: Pending[] = [];
  for (const row of table.value.rows) {
    rowsRead += 1;
    const key = (row.cells[columns.value.key] ?? '').trim();
    const fingerprint = (row.cells[columns.value.fingerprint] ?? '').trim();
    const written = unguardCell(row.cells[columns.value.text] ?? '');
    if (written.trim() === '') {
      counts.empty += 1;
      continue;
    }
    if (key === '' || fingerprint === '') {
      refuse({ rowNumber: row.rowNumber, key, code: 'incomplete-row' });
      continue;
    }
    if (seen.has(key)) {
      refuse({ rowNumber: row.rowNumber, key, code: 'duplicate-key' });
      continue;
    }
    seen.add(key);
    const record = keys.get(key);
    if (record === undefined || record.state !== 'active') {
      refuse({ rowNumber: row.rowNumber, key, code: 'unknown-key' });
      continue;
    }
    if (record.fingerprint !== fingerprint) {
      refuse({ rowNumber: row.rowNumber, key, code: 'english-changed' });
      continue;
    }
    pending.push({ rowNumber: row.rowNumber, key: record, text: written });
  }

  const now = deps.clock.now();
  const target = { language: language.code, plurals: language.pluralCategories };
  for (let from = 0; from < pending.length; from += IMPORT_UNIT_ROWS) {
    const chunk = pending.slice(from, from + IMPORT_UNIT_ROWS);
    const unit = await deps.unitOfWork.run<readonly ChunkOutcome[], TranslationsFailure>(
      market,
      async () => {
        const outcomes: ChunkOutcome[] = [];
        let changed = false;
        for (const item of chunk) {
          const existing = await deps.translations.find(market, language.code, item.key.key);
          if (isUnchanged(existing, item, options.asDraft)) {
            outcomes.push({ item, unchanged: true });
            continue;
          }
          if (options.dryRun) {
            outcomes.push(dryRowOutcome(item, language, options.asDraft));
            continue;
          }
          // A refused or stale row writes nothing, so the rows that passed stay.
          const saved = await writeText(
            deps,
            context,
            adminId,
            target,
            item.key,
            existing,
            {
              text: item.text,
              asDraft: options.asDraft,
              expectedVersion: existing?.version ?? 0,
              noteChange: false,
            },
            now,
          );
          if (saved.ok) {
            changed = true;
            outcomes.push({ item, status: saved.value.row.status });
          } else if (saved.error.code === 'translations.rejected') {
            outcomes.push({ item, refusal: 'rejected', problems: saved.error.problems });
          } else {
            outcomes.push({ item, refusal: 'conflict' });
          }
        }
        // One catalogue change for the unit: a file of many texts is one new version, not many.
        if (changed) {
          await deps.translations.noteChange(market, language.code, now, CATALOGUE_BATCH_WINDOW_MS);
        }
        return ok(outcomes);
      },
    );
    if (!unit.ok) return unit;
    for (const outcome of unit.value) {
      if ('unchanged' in outcome) counts.unchanged += 1;
      else if ('refusal' in outcome) {
        refuse({
          rowNumber: outcome.item.rowNumber,
          key: outcome.item.key.key,
          code: outcome.refusal,
          ...(outcome.problems === undefined ? {} : { problems: outcome.problems }),
        });
      } else tally(outcome.status);
    }
  }

  const saved = counts.reviewed + counts.needsApproval + counts.drafts;
  if (!options.dryRun) {
    await deps.unitOfWork.run<null, TranslationsFailure>(market, async () => {
      await deps.audit.record(
        context,
        TranslationsImported.entry(added.value.id, {
          after: {
            language: language.code as never,
            saved,
            refused: counts.refused,
            asDraft: options.asDraft,
          },
        }),
      );
      return ok(null);
    });
  }
  return ok({
    language: language.code,
    dryRun: options.dryRun,
    asDraft: options.asDraft,
    rowsRead,
    ...counts,
    refusedRows,
  });
}

/**
 * The row's text is what is saved already and saving it again would change nothing: the same text
 * for the same English that is Reviewed or waiting for approval (or, for a Draft import, already a
 * Draft). A Changed, Obsolete or Draft row with the same text is saved again, so the translator's
 * file re-confirms it.
 */
function isUnchanged(existing: TranslationRecord | null, item: Pending, asDraft: boolean): boolean {
  if (existing === null || existing.text !== item.text) return false;
  if (existing.englishFingerprint !== item.key.fingerprint) return false;
  if (existing.status === 'reviewed' || existing.status === 'needs-approval') return true;
  return asDraft && existing.status === 'draft';
}

type ChunkOutcome =
  | { readonly item: Pending; readonly unchanged: true }
  | {
      readonly item: Pending;
      readonly refusal: ImportRowRefusal;
      readonly problems?: readonly SaveProblem[];
    }
  | { readonly item: Pending; readonly status: string };

/** What a save would do, without writing: the same checks, the status they would give. */
function dryRowOutcome(item: Pending, language: SupportedLanguage, asDraft: boolean): ChunkOutcome {
  const judged = judgeSave({
    language: language.code,
    key: item.key.key,
    kind: item.key.kind,
    english: item.key.english,
    text: item.text,
    pluralCategories: language.pluralCategories,
    asDraft,
  });
  return judged.ok
    ? { item, status: judged.value.status }
    : { item, refusal: 'rejected', problems: judged.error };
}

function logOutcome(context: CallContext, action: string, language: string, outcome: string): void {
  // Codes only: never a key, a text or a problem's detail.
  logger.log({
    msg: `languages.translations-${action}`,
    outcome,
    language,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}
