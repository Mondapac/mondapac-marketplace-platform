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
import {
  AI_DRAFT_COLUMNS,
  AI_SOURCE_NAME,
  aiDraftColumn,
  DRAFT_DOUBTS,
  HUMAN_REVIEW_COLUMN,
  KEY_PATTERN,
  MAX_DETAILS,
  needsHumanReview,
  NO_DOUBT,
  recheckDraft,
  translatorNote,
  type DraftDoubt,
} from '@mondapac/translation-kit';
import { TranslationsExported, TranslationsImported } from '../domain/audit';
import { surfaceOfKey, type LanguageSurface } from '../domain/surfaces';
import { supportedLanguage, type SupportedLanguage } from '../domain/supported-languages';
import { allowsKind, allowsLanguage, type TranslatorAccess } from '../domain/translator-scope';
import {
  englishClaims,
  hasNewClaim,
  isAiDraft,
  isUnapprovedAi,
  sameWords,
  KEY_KINDS,
  type AiSource,
  type KeyKind,
  type SaveProblem,
  type TranslationListStatus,
} from '../domain/translation';
import { judgeSave } from './judge';
import { adminAccountId, type FieldIssue } from './languages-flow';
import type {
  TranslationFilePart,
  TranslationKeyRecord,
  TranslationRecord,
} from './ports/translation.repository';
import type { TranslationsDependencies } from './translations-dependencies';
import { noteTextChange, writeText, type TranslationsFailure } from './translations-flow';

// The translator's XLSX file (ADR-0057 decision 9; language module design 6.1 and 9): the export
// of one part of a language (where the text is shown, its area) and the import of the file the
// translator sends back. The file is a plain table: one sheet named after the language, one row per
// active key, columns A to I below, never more rows than the import reads (5,000). The import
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
const HEADER_VERSION = 'Version';

/** Rows saved per unit of work: a long file is many short units, never one that holds locks for long. */
export const IMPORT_UNIT_ROWS = 200;
/** The rows of one file: what the import reads, so that a file made here can always come back. */
export const FILE_MAX_ROWS = IMPORT_LIMITS.rows;
/** Keys looked up in one statement. */
const KEYS_PER_READ = 500;
/** The keys of left-out texts that the Read me names; the count is always whole. */
const READ_ME_KEYS = 20;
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

/** Where a text is shown, in the words of the panel's "Where" filter. */
const KIND_LABEL: Readonly<Record<KeyKind, string>> = {
  site: 'Site',
  email: 'Emails',
  page: 'Pages',
  admin: 'Admin panel',
  seller: 'Seller panel',
};

const whereOf = (kinds: readonly KeyKind[]): string =>
  KEY_KINDS.every((kind) => kinds.includes(kind))
    ? 'everywhere'
    : kinds.map((kind) => KIND_LABEL[kind]).join(', ');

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
  /** Where the texts are shown; every kind when left out. */
  readonly kind?: unknown;
  /** One area; every area when left out. */
  readonly area?: unknown;
  /** Only the texts with the flag "Needs human review": the file of a specialist translator. */
  readonly humanReview?: unknown;
  /** Which file, from 1, when the choice holds more than {@link FILE_MAX_ROWS} texts. */
  readonly part?: unknown;
}

export type ExportTranslationsFailure =
  | TranslationsFailure
  /** The choice does not fit in one file and no `part` was named. */
  | { readonly code: 'batch.too-large'; readonly max: number; readonly total: number };

interface FileChoice {
  readonly kind: KeyKind | null;
  readonly area: string | null;
  readonly humanReview: boolean;
  readonly part: number | null;
}

function choiceOf(input: ExportTranslationsInput, fields: FieldIssue[]): FileChoice {
  const kind = KEY_KINDS.find((each) => each === input?.kind) ?? null;
  if (input?.kind !== undefined && kind === null) fields.push({ path: 'kind', code: 'value' });
  const area = typeof input?.area === 'string' && input.area !== '' ? input.area : null;
  if (input?.area !== undefined && (area === null || area.length > 200)) {
    fields.push({ path: 'area', code: 'value' });
  }
  if (input?.humanReview !== undefined && typeof input.humanReview !== 'boolean') {
    fields.push({ path: 'humanReview', code: 'type' });
  }
  const part =
    typeof input?.part === 'number' && Number.isInteger(input.part) && input.part >= 1
      ? input.part
      : null;
  if (input?.part !== undefined && (part === null || part > 1000)) {
    fields.push({ path: 'part', code: 'value' });
  }
  return { kind, area, humanReview: input?.humanReview === true, part };
}

/** The parts a file can be asked for, and the most texts one file holds. */
export interface TranslationFileParts {
  readonly maxRows: number;
  readonly parts: readonly TranslationFilePart[];
}

/**
 * `languages.list-translation-file-parts`: how many active texts each kind and area holds, so the
 * panel can offer the parts of a translator's file before it is made. Needs
 * `languages.translation.edit`.
 */
export async function listTranslationFileParts(
  deps: TranslationsDependencies,
  context: CallContext,
): Promise<Result<TranslationFileParts, TranslationsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const { kinds } = await deps.translators.accessOf(context);
  if (kinds.length === 0) return err({ code: 'access.denied' });
  const read = await deps.unitOfWork.run<readonly TranslationFilePart[], TranslationsFailure>(
    context.market,
    async () => ok(await deps.translations.fileParts(context.market, kinds)),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const order = (part: TranslationFilePart) => KEY_KINDS.indexOf(part.kind);
  const parts = [...read.value].sort(
    (a, b) => order(a) - order(b) || ((a.area ?? '') < (b.area ?? '') ? -1 : 1),
  );
  return ok({ maxRows: FILE_MAX_ROWS, parts });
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
  content: { readonly holds: string; readonly tooLong: readonly string[] },
): readonly string[] {
  return [
    `Mondapac — text for translation (${language.englishName})`,
    `Market ${marketId} · exported ${dateOf(at)} (UTC)${release === null ? '' : ` · release ${release}`}`,
    content.holds,
    ...(content.tooLong.length === 0
      ? []
      : [
          `Left out, because a cell cannot hold them (translate them in the panel): ${content.tooLong.length}. ${content.tooLong.slice(0, READ_ME_KEYS).join(', ')}${content.tooLong.length > READ_ME_KEYS ? ', …' : ''}`,
        ]),
    `Write the translation in column F (${language.englishName}). Do not change the other columns. Leave a row empty if unsure: an empty row is skipped.`,
    `A text that is already in column F and stays there counts as checked by you when the file comes back. Empty the cell if you did not check it.`,
    'A text with the status AI draft was written by a computer. Write your own words over it if it is wrong; if you leave it as it is, it stays an AI draft until somebody approves it in the panel.',
    'A text that needs human review loses that mark when you write other words. If its words are right, tell your Mondapac contact: a person marks it as reviewed in the panel.',
    'Keep everything in {curly braces} exactly as it is. Keep <tag>…</tag> pairs around the matching words.',
    `Plural rows ({count, plural, …}): write every plural form your language needs (${language.pluralCategories.join(', ')}).`,
    'Use Latin digits 0–9. Brand and product names stay in English.',
    'Column G (fingerprint) lets the platform refuse a row if the English changed after this file was made.',
    'Column H shows the status of the text when the file was made. It is information only and is ignored when the file is imported.',
    'Column I (version) lets the platform refuse a row if somebody changed the translation after this file was made, so that an old text never comes back. Download a new file before you change a text that you already sent.',
    'A text with a claim word (a certification, an allergen or a dietary claim) needs a second person to approve it after the import. So do the panel texts about money, certificates, declarations and deleting, and the protected texts of the emails.',
  ];
}

/** A text the import would refuse the whole file for: a cell holds at most this many characters. */
const fitsCell = (text: string): boolean => guardCell(text).length <= IMPORT_LIMITS.cellChars;

/**
 * `languages.export-translations`: a translator's file of one language: the active keys of the
 * chosen kind and area (all of them when none is named), or only the ones that need human review, with their English, a note for the
 * translator, the text written so far, the fingerprint of the English and the version of the
 * translation (0 when there is none). A file holds at most
 * {@link FILE_MAX_ROWS} rows; a larger choice needs `part`. A text too long for a cell is left out
 * and named in the Read me. Every cell is text, and a text that a spreadsheet would run as a
 * formula is written with a leading quote that the import takes off (design 9). Needs
 * `languages.translation.edit`.
 */
export async function exportTranslations(
  deps: TranslationsDependencies,
  context: CallContext,
  input: ExportTranslationsInput,
): Promise<Result<TranslationFile, ExportTranslationsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: FieldIssue[] = [];
  const language = languageOf(deps, context, input?.language, fields);
  const choice = choiceOf(input, fields);
  if (language === null || fields.length > 0) return err({ code: 'validation.failed', fields });
  const access = await deps.translators.accessOf(context);
  if (
    !allowsLanguage(access, language.code) ||
    (choice.kind !== null && !allowsKind(access, choice.kind))
  ) {
    return err({ code: 'access.denied' });
  }
  const now = deps.clock.now();

  const result = await deps.unitOfWork.run<
    {
      readonly rows: readonly (readonly string[])[];
      readonly tooLong: readonly string[];
      readonly files: number;
      readonly release: number | null;
    },
    ExportTranslationsFailure
  >(context.market, async () => {
    const added = await deps.languages.find(context.market, language.code);
    if (added === null) return err({ code: 'languages.not-found' });
    const offset = ((choice.part ?? 1) - 1) * FILE_MAX_ROWS;
    const [found, recorded] = await Promise.all([
      deps.translations.fileRows(context.market, {
        language: language.code,
        kinds: choice.kind === null ? access.kinds : [choice.kind],
        area: choice.area,
        humanReview: choice.humanReview,
        offset,
        limit: FILE_MAX_ROWS,
      }),
      deps.translations.recordedRelease(context.market),
    ]);
    if (choice.part === null && found.total > FILE_MAX_ROWS) {
      return err({ code: 'batch.too-large', max: FILE_MAX_ROWS, total: found.total });
    }
    if (found.total === 0 && choice.area !== null && !choice.humanReview) {
      return err({ code: 'validation.failed', fields: [{ path: 'area', code: 'value' }] });
    }
    const files = Math.max(1, Math.ceil(found.total / FILE_MAX_ROWS));
    if (choice.part !== null && choice.part > files) {
      return err({ code: 'validation.failed', fields: [{ path: 'part', code: 'value' }] });
    }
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
        HEADER_VERSION,
      ],
    ];
    const tooLong: string[] = [];
    for (const { key, translation } of found.rows) {
      const text =
        translation === null || translation.status === 'obsolete' ? '' : translation.text;
      if (!fitsCell(key.english) || !fitsCell(text)) {
        tooLong.push(key.key);
        continue;
      }
      rows.push([
        String(rows.length),
        key.kind,
        key.key,
        guardCell(key.english),
        guardCell(translatorNote(key.english)),
        text === '' ? '' : guardCell(text),
        key.fingerprint,
        translation?.aiDraft === true ? 'AI draft' : STATUS_LABEL[translation?.status ?? 'missing'],
        String(translation?.version ?? 0),
      ]);
    }
    await deps.audit.record(
      context,
      TranslationsExported.entry(added.id, {
        after: {
          language: language.code as never,
          rows: rows.length - 1,
          kind: choice.kind,
          oneArea: choice.area !== null,
          humanReview: choice.humanReview,
          part: choice.part ?? 1,
        },
      }),
    );
    return ok({ rows, tooLong, files, release: recorded?.release ?? null });
  });
  if (!result.ok) {
    logOutcome(context, 'export', language.code, result.error.code);
    return result;
  }
  const { rows, tooLong, files, release } = result.value;
  const part = choice.part ?? 1;
  const holds = [
    `Where: ${whereOf(choice.kind === null ? access.kinds : [choice.kind])}`,
    `Area: ${choice.area ?? 'all'}`,
    ...(choice.humanReview ? ['Only the texts that need human review'] : []),
    ...(files === 1 ? [] : [`File ${part} of ${files}`]),
  ].join(' · ');
  const bytes = await deps.workbook.build({
    languageName: language.englishName,
    rightToLeft: language.direction === 'rtl',
    rows,
    readMe: readMeLines(language, context.market.marketId, now, release, { holds, tooLong }),
  });
  logOutcome(context, 'export', language.code, 'done');
  const name = [
    'mondapac-translations',
    language.code,
    context.market.marketId,
    ...(choice.kind === null ? [] : [choice.kind]),
    ...(choice.area === null ? [] : [choice.area.replace(/[^A-Za-z0-9_-]/gu, '')]),
    ...(choice.humanReview ? ['human-review'] : []),
    ...(files === 1 ? [] : [`${part}of${files}`]),
    dateOf(now),
  ];
  return ok({ filename: `${name.join('-')}.xlsx`, bytes, rows: rows.length - 1 });
}

// ---- import --------------------------------------------------------------------------------

export interface ImportTranslationsInput {
  readonly language?: unknown;
  /** The file, base64. */
  readonly data?: unknown;
  /** Save every row as a Draft: nothing reaches buyers or waits for a second person. */
  readonly asDraft?: unknown;
  /** The file holds AI drafts (its columns say so too): every row is saved as an AI draft. */
  readonly aiDrafts?: unknown;
  /** Read and check only: the answer says what would happen, nothing is written. */
  readonly dryRun?: unknown;
}

export type ImportRowRefusal =
  /** The key is not an active key of this release, or not one the account may translate. */
  | 'unknown-key'
  /** The English of the key changed after the file was made (column G no longer matches). */
  | 'english-changed'
  /** The same key is in the file twice; the first row is the one that counts. */
  | 'duplicate-key'
  /** The key or the fingerprint cell is empty, or the version is no whole number. */
  | 'incomplete-row'
  /** A check refused the text (placeholders, plural forms, tags, characters, claim word). */
  | 'rejected'
  /** Someone changed the translation after the file was made, or while it was being imported. */
  | 'conflict'
  /** The words of an earlier AI draft, in a file made before another text took their place. */
  | 'ai-draft'
  /** The Check, Model, Run or Needs human review cell of an AI draft is empty or not one the checks know. */
  | 'marks-invalid';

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
  readonly aiDrafts: boolean;
  /**
   * A translator's file without the Version column (made before there was one): a translation that
   * changed after the file was made is not noticed.
   */
  readonly withoutVersions: boolean;
  /** Data rows of the sheet that were not blank. */
  readonly rowsRead: number;
  /** Texts saved as Reviewed: buyers see them. */
  readonly reviewed: number;
  /** Texts saved as Needs approval (a claim word or a sensitive panel text): they wait for a second person. */
  readonly needsApproval: number;
  /** Texts saved as Draft (the import was asked to). */
  readonly drafts: number;
  /** Rows whose text is the one already saved. */
  readonly unchanged: number;
  /** Of the texts saved: the ones that take the place of another saved text. */
  readonly replaced: number;
  /**
   * Of the texts saved: the ones already there as a Draft, or written for older English, that the
   * file confirms as they are.
   */
  readonly confirmed: number;
  /**
   * Of the texts saved: panel texts with a claim word that the English does not have. A warning, as
   * in the list (ADR-0068); such a text of the site is refused.
   */
  readonly newClaims: number;
  /** AI drafts left out, because a person wrote or approved the text that is there. */
  readonly kept: number;
  /** AI drafts saved with a doubt: the person who approves reads them with more care. */
  readonly doubtful: number;
  /** AI drafts saved with the flag "Needs human review": a specialist looks at them later. */
  readonly needHumanReview: number;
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
  /** Null in a file of AI drafts, and in a translator's file made before there was a version. */
  readonly version: number | null;
  /** The columns that only a file of AI drafts has. */
  readonly marks: {
    readonly check: number;
    readonly details: number;
    readonly model: number;
    readonly run: number;
    /** Null in a file made before there was the column. */
    readonly humanReview: number | null;
  } | null;
}

/** The columns the import needs, found by their header names; a missing or repeated one is refused. */
function columnsOf(
  header: readonly string[],
  language: SupportedLanguage,
  aiDrafts: boolean,
): Result<Columns, TranslationFileFailure> {
  const wanted = aiDrafts
    ? [...AI_DRAFT_COLUMNS, aiDraftColumn(language.englishName)]
    : [HEADER_KEY, HEADER_FINGERPRINT, language.englishName];
  const names = header.map((cell) => cell.trim());
  const found = wanted.map((name) => names.indexOf(name));
  // The column a file may have and need not: the version, or in a file of AI drafts the flag.
  const optional = aiDrafts ? HUMAN_REVIEW_COLUMN : HEADER_VERSION;
  const extra = names.indexOf(optional);
  const repeated = [...wanted, ...(extra === -1 ? [] : [optional])].filter(
    (name) => names.filter((each) => each === name).length > 1,
  );
  const missing = wanted.filter((_, index) => found[index] === -1);
  if (missing.length > 0 || repeated.length > 0) {
    return err({
      code: 'translations.columns-invalid',
      columns: [...new Set([...missing, ...repeated])],
    });
  }
  const at = (name: string) => found[wanted.indexOf(name)] as number;
  return ok({
    key: at(HEADER_KEY),
    fingerprint: at(HEADER_FINGERPRINT),
    text: at(wanted[wanted.length - 1] as string),
    version: aiDrafts || extra === -1 ? null : extra,
    marks: aiDrafts
      ? {
          check: at('Check'),
          details: at('Details'),
          model: at('Model'),
          run: at('Run'),
          humanReview: extra === -1 ? null : extra,
        }
      : null,
  });
}

/** The version a cell names; undefined when it is empty or not a whole number. */
function versionOf(cell: string | undefined): number | undefined {
  const value = (cell ?? '').trim();
  return /^\d{1,9}$/u.test(value) ? Number(value) : undefined;
}

const isDoubt = (code: string): code is DraftDoubt =>
  (DRAFT_DOUBTS as readonly string[]).includes(code);

/** The marks of one AI draft as its file gives them; null when a cell is empty or not known. */
function sourceOf(cells: readonly string[], marks: NonNullable<Columns['marks']>): AiSource | null {
  const cell = (index: number) => (cells[index] ?? '').trim();
  const [model, run] = [cell(marks.model), cell(marks.run)];
  const codes = cell(marks.check).split(/\s+/u);
  const doubts = codes.length === 1 && codes[0] === NO_DOUBT ? [] : codes;
  if (!AI_SOURCE_NAME.test(model) || !AI_SOURCE_NAME.test(run) || !doubts.every(isDoubt))
    return null;
  // One line of plain words: the note is written by a model and shown to a person.
  const note = unguardCell(cell(marks.details))
    .replace(/[\p{Cc}\p{Cf}\p{Z}]+/gu, ' ')
    .trim();
  return {
    model,
    run,
    doubts: [...new Set(doubts)],
    note: note === '' ? null : [...note].slice(0, MAX_DETAILS).join(''),
  };
}

/**
 * The source with the doubts that the server finds itself. The file is untrusted: it can add a doubt, and
 * only the ones that need its second reading or the glossary depend on it.
 */
function recheck(
  source: AiSource,
  key: TranslationKeyRecord,
  language: string,
  text: string,
): Result<AiSource, readonly SaveProblem[]> {
  const { errors, doubts } = recheckDraft({ language, english: key.english, text });
  if (errors.length > 0) {
    return err(errors.map((code): SaveProblem => ({ code: `draft.${code}` })));
  }
  const found = new Set<DraftDoubt>([...source.doubts, ...doubts]);
  if (englishClaims(key.english)) found.add('claim');
  if (hasNewClaim({ language, kind: key.kind, english: key.english, text })) found.add('new-claim');
  return ok({ ...source, doubts: DRAFT_DOUBTS.filter((code) => found.has(code)) });
}

interface Pending {
  readonly rowNumber: number;
  readonly key: TranslationKeyRecord;
  readonly text: string;
  /** The version of the translation when the file was made, 0 for none; null when the file does not say. */
  readonly madeAtVersion: number | null;
  /** Set for every row of a file of AI drafts, and only there. */
  readonly ai: AiSource | null;
  /** The AI draft carries the flag "Needs human review": its file or the rule of the store asks for it. */
  readonly humanReview: boolean;
}

/**
 * `languages.import-translations`: applies the translator's file to one language. The file is read
 * with the shared hardened XLSX parser (size, zip bomb, macro, formula and row limits, in an
 * isolated worker) and only the sheet named after the language. Each row is then judged: no
 * translation written is skipped; a key that is not active, a fingerprint that no longer matches
 * the English (the English changed after the file was made), a repeated key or a text the checks
 * refuse is refused and listed; a text equal to the one saved is left alone; a row whose translation
 * changed after the file was made (its version moved) is refused, so that an old text never takes the
 * place of a newer one (a file without the Version column skips this check); every other row is
 * saved as a save in the list would be (Reviewed at once, or Needs approval when it has a claim
 * word or is a sensitive panel text, or Draft with `asDraft`). With `dryRun` nothing is written.
 * With `aiDrafts` the file has the columns of the draft tools, and every row is saved as an AI draft: the
 * server sets that, takes nothing from a person's or an approved text, finds the doubts again that it can,
 * and sets the flag "Needs human review", which the file can add and never take away.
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
  if (input?.aiDrafts !== undefined && typeof input.aiDrafts !== 'boolean') {
    fields.push({ path: 'aiDrafts', code: 'type' });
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
  const access = await deps.translators.accessOf(context);
  if (!allowsLanguage(access, language.code)) return err({ code: 'access.denied' });
  const aiDrafts = input.aiDrafts === true;
  const asDraft = aiDrafts || input.asDraft === true;
  const dryRun = input.dryRun === true;

  const result = await run(deps, context, adminId, language, Buffer.from(data, 'base64'), {
    access,
    asDraft,
    aiDrafts,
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
  options: {
    readonly access: TranslatorAccess;
    readonly asDraft: boolean;
    readonly aiDrafts: boolean;
    readonly dryRun: boolean;
  },
): Promise<Result<TranslationImportReport, TranslationFileFailure>> {
  const { market } = context;
  // The language must be added to the Market, whatever the file holds.
  const added = await deps.unitOfWork.run<
    { readonly id: Id<'MarketLanguage'> },
    TranslationsFailure
  >(
    market,
    async () => {
      const row = await deps.languages.find(market, language.code);
      return row === null ? err({ code: 'languages.not-found' }) : ok({ id: row.id });
    },
    { readOnly: true },
  );
  if (!added.ok) return added;

  const table = await readImportFile(bytes, IMPORT_LIMITS, [deps.fileParser], {
    sheet: language.englishName,
  });
  if (!table.ok) return table;
  const columns = columnsOf(table.value.header, language, options.aiDrafts);
  if (!columns.ok) return columns;

  // Only the keys the file names are read. A name that no key can have is not looked up.
  const keyCell = columns.value.key;
  const named = new Set(
    table.value.rows
      .map((row) => (row.cells[keyCell] ?? '').trim())
      .filter((name) => KEY_PATTERN.test(name)),
  );
  const found = await deps.unitOfWork.run<readonly TranslationKeyRecord[], TranslationsFailure>(
    market,
    async () => {
      const names = [...named];
      const read: TranslationKeyRecord[] = [];
      for (let from = 0; from < names.length; from += KEYS_PER_READ) {
        const part = names.slice(from, from + KEYS_PER_READ);
        read.push(...(await deps.translations.catalogueKeys(market, part)));
      }
      return ok(read);
    },
    { readOnly: true },
  );
  if (!found.ok) return found;
  // A key outside the account's surfaces is refused like one that does not exist.
  const keys = new Map(
    found.value.filter((key) => allowsKind(options.access, key.kind)).map((key) => [key.key, key]),
  );
  const seen = new Set<string>();
  const refusedRows: ImportRefusedRow[] = [];
  const counts = {
    reviewed: 0,
    needsApproval: 0,
    drafts: 0,
    unchanged: 0,
    replaced: 0,
    confirmed: 0,
    newClaims: 0,
    kept: 0,
    doubtful: 0,
    needHumanReview: 0,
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
    const key = (row.cells[keyCell] ?? '').trim();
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
    const madeAtVersion =
      columns.value.version === null ? null : versionOf(row.cells[columns.value.version]);
    if (madeAtVersion === undefined) {
      refuse({ rowNumber: row.rowNumber, key, code: 'incomplete-row' });
      continue;
    }
    const { marks } = columns.value;
    if (marks === null) {
      pending.push({
        rowNumber: row.rowNumber,
        key: record,
        text: written,
        madeAtVersion,
        ai: null,
        humanReview: false,
      });
      continue;
    }
    const source = sourceOf(row.cells, marks);
    const asked = marks.humanReview === null ? '' : (row.cells[marks.humanReview] ?? '').trim();
    if (source === null || (asked !== '' && asked.toLowerCase() !== 'yes')) {
      refuse({ rowNumber: row.rowNumber, key, code: 'marks-invalid' });
      continue;
    }
    const checked = recheck(source, record, language.code, written);
    if (!checked.ok) {
      refuse({ rowNumber: row.rowNumber, key, code: 'rejected', problems: checked.error });
      continue;
    }
    pending.push({
      rowNumber: row.rowNumber,
      key: record,
      text: written,
      madeAtVersion,
      ai: checked.value,
      humanReview:
        asked !== '' ||
        needsHumanReview({ key, english: record.english, doubts: checked.value.doubts }),
    });
  }

  const now = deps.clock.now();
  const target = { language: language.code, plurals: language.pluralCategories };
  for (let from = 0; from < pending.length; from += IMPORT_UNIT_ROWS) {
    const chunk = pending.slice(from, from + IMPORT_UNIT_ROWS);
    const unit = await deps.unitOfWork.run<readonly ChunkOutcome[], TranslationsFailure>(
      market,
      async () => {
        const outcomes: ChunkOutcome[] = [];
        const changed = new Set<LanguageSurface>();
        // One read for the unit; a text saved after it moves its version, so its row is refused.
        const texts = await deps.translations.findMany(
          market,
          language.code,
          chunk.map((item) => item.key.key),
        );
        const saved = new Map(texts.map((row) => [row.key, row]));
        // The words of the AI drafts that were there before: a file made at that time brings them back.
        const drafted = await deps.translations.earlierAiTexts(
          market,
          language.code,
          options.aiDrafts
            ? []
            : chunk
                .filter(({ key, text }) => {
                  const now = saved.get(key.key);
                  return now !== undefined && !sameWords(now.text, text);
                })
                .map(({ key }) => key.key),
        );
        for (const item of chunk) {
          const existing = saved.get(item.key.key) ?? null;
          if (item.ai !== null && isOfPerson(existing)) {
            outcomes.push({ item, kept: true });
            continue;
          }
          if (isUnchanged(existing, item, options.asDraft)) {
            outcomes.push({ item, unchanged: true });
            continue;
          }
          if (drafted.get(item.key.key)?.some((text) => sameWords(text, item.text)) === true) {
            outcomes.push({ item, refusal: 'ai-draft' });
            continue;
          }
          if (isOutdated(existing, item, adminId)) {
            outcomes.push({ item, refusal: 'conflict' });
            continue;
          }
          if (options.dryRun) {
            outcomes.push(dryRowOutcome(item, existing, language, options.asDraft));
            continue;
          }
          // A refused or stale row writes nothing, so the rows that passed stay.
          const written = await writeText(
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
              ...(item.ai === null ? {} : { ai: item.ai, humanReview: item.humanReview }),
            },
            now,
          );
          if (written.ok) {
            changed.add(surfaceOfKey(item.key.key));
            outcomes.push({ item, status: written.value.row.status, over: overOf(existing, item) });
          } else if (written.error.code === 'translations.rejected') {
            outcomes.push({ item, refusal: 'rejected', problems: written.error.problems });
          } else {
            outcomes.push({ item, refusal: 'conflict' });
          }
        }
        // One change per surface for the unit: a file of many texts is one new version, not many. In
        // the order of a key sync, so that the two never wait for each other's rows.
        for (const surface of [...changed].sort()) {
          await noteTextChange(deps, market, language.code, surface, now);
        }
        return ok(outcomes);
      },
    );
    if (!unit.ok) return unit;
    for (const outcome of unit.value) {
      if ('unchanged' in outcome) counts.unchanged += 1;
      else if ('kept' in outcome) counts.kept += 1;
      else if ('refusal' in outcome) {
        refuse({
          rowNumber: outcome.item.rowNumber,
          key: outcome.item.key.key,
          code: outcome.refusal,
          ...(outcome.problems === undefined ? {} : { problems: outcome.problems }),
        });
      } else {
        tally(outcome.status);
        if (outcome.over !== null) counts[outcome.over] += 1;
        const { key, text, ai, humanReview } = outcome.item;
        if (ai !== null && ai.doubts.length > 0) counts.doubtful += 1;
        if (humanReview) counts.needHumanReview += 1;
        const row = { language: language.code, kind: key.kind, english: key.english, text };
        if (hasNewClaim(row)) counts.newClaims += 1;
      }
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
            author: options.aiDrafts ? 'ai' : 'person',
            withoutVersions: !options.aiDrafts && columns.value.version === null,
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
    aiDrafts: options.aiDrafts,
    withoutVersions: !options.aiDrafts && columns.value.version === null,
    rowsRead,
    ...counts,
    refusedRows,
  });
}

/**
 * The row's text is what is saved already and saving it again would change nothing: the same text
 * for the same English that is Reviewed or waiting for approval (or, for a Draft import, already a
 * Draft). A Changed, Obsolete or Draft row with the same text is saved again, so the translator's
 * file re-confirms it. An AI draft is confirmed by its approver, never by a file: sent back as it is, it
 * stays an AI draft.
 */
function isUnchanged(existing: TranslationRecord | null, item: Pending, asDraft: boolean): boolean {
  if (existing === null) return false;
  if (item.ai === null && isUnapprovedAi(existing) && sameWords(existing.text, item.text))
    return true;
  if (existing.text !== item.text) return false;
  if (item.ai !== null) {
    return (
      isAiDraft(existing) &&
      existing.englishFingerprint === item.key.fingerprint &&
      JSON.stringify([existing.ai?.doubts, existing.ai?.note]) ===
        JSON.stringify([item.ai.doubts, item.ai.note])
    );
  }
  if (existing.englishFingerprint !== item.key.fingerprint) return false;
  if (existing.status === 'reviewed' || existing.status === 'needs-approval') return true;
  return asDraft && existing.status === 'draft';
}

/**
 * The translation changed after the file was made, so the file knows only an older text: a correction, an
 * approval or a colleague's step back to Draft stays. Two rows pass. An AI draft that came in meanwhile
 * gives way to a person's words, as everywhere. And the first words of a text may be sent again by their own
 * author while nothing else happened to them (saved as drafts first, then as finished with the same file).
 */
const isOutdated = (
  existing: TranslationRecord | null,
  item: Pending,
  uploader: Id<'Account'>,
): boolean =>
  item.madeAtVersion !== null &&
  item.madeAtVersion !== (existing?.version ?? 0) &&
  !(existing !== null && isUnapprovedAi(existing)) &&
  !(
    item.madeAtVersion === 0 &&
    existing?.version === 1 &&
    existing.text === item.text &&
    existing.authorAccountId === uploader
  );

/**
 * A person wrote the text (also when its English changed since), or approved the AI's words for the present
 * English: no AI draft takes its place.
 */
const isOfPerson = (existing: TranslationRecord | null): boolean =>
  existing !== null && (existing.ai === null || existing.status === 'reviewed');

type ChunkOutcome =
  | { readonly item: Pending; readonly unchanged: true }
  | { readonly item: Pending; readonly kept: true }
  | {
      readonly item: Pending;
      readonly refusal: ImportRowRefusal;
      readonly problems?: readonly SaveProblem[];
    }
  | { readonly item: Pending; readonly status: string; readonly over: Over };

/** What a saved row does to the text that was there: nothing there, another text, or the same one. */
type Over = 'replaced' | 'confirmed' | null;

const overOf = (existing: TranslationRecord | null, item: Pending): Over =>
  existing === null ? null : existing.text === item.text ? 'confirmed' : 'replaced';

/** What a save would do, without writing: the same checks, the status they would give. */
function dryRowOutcome(
  item: Pending,
  existing: TranslationRecord | null,
  language: SupportedLanguage,
  asDraft: boolean,
): ChunkOutcome {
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
    ? { item, status: judged.value.status, over: overOf(existing, item) }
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
