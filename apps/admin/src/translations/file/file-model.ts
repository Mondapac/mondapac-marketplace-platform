import type { ApiFailure } from '../../api/client.ts';
import type { TranslationKind } from '../types.ts';

// The translator's file (languages module; translation plan 0.6): the parts it can be made for, the
// answer of an upload and the small rules the panel keeps about them. The answers hold counts, keys
// and codes, never a text of the file.

export const FILE_PARTS_PATH = 'languages/admin/translations/file-parts';
export const FILE_EXPORT_PATH = 'languages/admin/translations/export';
export const FILE_IMPORT_PATH = 'languages/admin/translations/import';
export const FILE_UPLOAD_HREF = '/content/translations/import';

/** The API's own limit of an uploaded file. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export interface FilePart {
  readonly kind: TranslationKind;
  /** Null for texts whose area is not worked out yet: only "All areas" holds them. */
  readonly area: string | null;
  readonly texts: number;
}

export interface FileParts {
  readonly maxRows: number;
  readonly parts: readonly FilePart[];
}

/** The texts of a place, or of one of its areas. */
export function textsIn(parts: readonly FilePart[], kind: string, area: string): number {
  return parts
    .filter((part) => part.kind === kind && (area === '' || part.area === area))
    .reduce((sum, part) => sum + part.texts, 0);
}

/** How many files a choice takes: at least one. */
export const filesFor = (texts: number, maxRows: number): number =>
  Math.max(1, Math.ceil(texts / maxRows));

/** The query of one file. The place is always named: a file is made for one part at a time. */
export function fileQuery(choice: {
  readonly language: string;
  readonly kind: string;
  readonly area: string;
  readonly part: number;
  /** Only the texts with the flag "Needs human review". */
  readonly humanReview?: boolean;
}): string {
  return new URLSearchParams({
    language: choice.language,
    kind: choice.kind,
    ...(choice.area === '' ? {} : { area: choice.area }),
    part: String(choice.part),
    ...(choice.humanReview === true ? { humanReview: 'true' } : {}),
  }).toString();
}

export interface RefusedRow {
  readonly rowNumber: number;
  /** Empty when the row has no key. */
  readonly key: string;
  readonly code: string;
  readonly problems?: readonly { readonly code: string; readonly detail?: string }[];
}

export interface UploadReport {
  readonly language: string;
  readonly dryRun: boolean;
  readonly asDraft: boolean;
  /** The file holds AI drafts: each text waits for a person. */
  readonly aiDrafts: boolean;
  /** A translator's file that does not say which version of each translation it was made from. */
  readonly withoutVersions: boolean;
  readonly rowsRead: number;
  readonly reviewed: number;
  readonly needsApproval: number;
  readonly drafts: number;
  readonly unchanged: number;
  readonly replaced: number;
  readonly confirmed: number;
  /** Panel texts with a claim word that the English does not have: saved, with a warning. */
  readonly newClaims: number;
  /** AI drafts left out, because a person wrote or approved the text that is there. */
  readonly kept: number;
  /** AI drafts saved with a doubt. */
  readonly doubtful: number;
  /** AI drafts saved with the flag "Needs human review". */
  readonly needHumanReview: number;
  readonly empty: number;
  readonly refused: number;
  /** The first refused rows (the API lists at most 200). */
  readonly refusedRows: readonly RefusedRow[];
}

/** The texts the upload saves (or would save). */
export const savedIn = (report: UploadReport): number =>
  report.reviewed + report.needsApproval + report.drafts;

/** What is said about a refused upload: a key under `translations.file.problem`. */
export interface UploadProblem {
  readonly key: string;
  /** The same file may pass when it is sent again. */
  readonly again: boolean;
  /** The missing or repeated columns, for `columns`. */
  readonly columns?: string;
  readonly row?: number;
}

const FILE_PROBLEMS: Readonly<Record<string, string>> = {
  'file.too-large': 'too-large',
  'request.too-large': 'too-large',
  'file.unpacked-too-large': 'unpacked',
  'file.unsupported-type': 'not-xlsx',
  'file.empty': 'no-rows',
  'file.no-rows': 'no-rows',
  'file.sheet-not-found': 'sheet',
  'file.formula-cell': 'formula',
  'file.cell-too-long': 'cell',
  'file.too-many-rows': 'rows',
  'file.too-many-columns': 'many-columns',
  'file.too-complex': 'unreadable',
  'file.unreadable': 'unreadable',
  'languages.not-found': 'language',
  'validation.failed': 'unreadable',
};

/** The columns a refused file lacks or repeats; empty for every other refusal. */
const badColumns = (failure: ApiFailure): readonly string[] =>
  failure.code === 'translations.columns-invalid' ? (failure.details?.columns ?? []) : [];

/**
 * A file sent as a translator's work that may be one of AI drafts: only the column of the language is
 * not there, because AI drafts have "AI draft: Persian" in its place.
 */
export function holdsAiDrafts(failure: ApiFailure, languageName: string): boolean {
  const columns = badColumns(failure);
  return columns.length === 1 && columns[0] === languageName;
}

/** `saving`: the upload itself was refused, so part of the file may be saved already. */
export function problemOf(failure: ApiFailure, saving: boolean): UploadProblem {
  if (failure.code === 'translations.columns-invalid') {
    const columns = badColumns(failure);
    // Only a file sent as AI drafts is asked for these; without any of them it is another file.
    const notAi =
      columns.includes('Model') &&
      columns.includes('Run') &&
      columns.some((name) => name.startsWith('AI draft: '));
    return notAi
      ? { key: 'not-ai', again: false }
      : { key: 'columns', again: false, columns: columns.join(', ') };
  }
  const named = FILE_PROBLEMS[failure.code];
  if (named !== undefined) {
    const row = (failure.details as { readonly rowNumber?: number } | undefined)?.rowNumber;
    // A cell or formula problem names its row when the API knows it.
    return (named === 'formula' || named === 'cell') && row !== undefined
      ? { key: `${named}-row`, again: false, row }
      : { key: named, again: false };
  }
  if (failure.code === 'file.busy') return { key: 'busy', again: true };
  if (failure.code === 'request.csrf') return { key: 'csrf', again: false };
  if (failure.status === 403) return { key: 'denied', again: false };
  return { key: saving ? 'stopped' : 'unavailable', again: true };
}
