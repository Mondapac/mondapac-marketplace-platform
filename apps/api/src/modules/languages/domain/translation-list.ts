import type { DraftDoubt } from '@mondapac/translation-kit';
import type { KeyKind, TranslationListStatus } from './translation';

// The Translations super list (ADR-0057; language module design 6.3, build phase 7). Pure: no I/O.
// The rows are grouped, filtered, counted, sorted and paged by the database (one listed raw read,
// ADR-0030); the same rules in TypeScript, for the in-memory store and the parity test, are in
// `application/testing/translation-list-reference.ts`.
// Keys that hold the same English text, and the same translation, are one row; saving the row
// writes the translation of every key it holds. A key whose translation differs from the others
// leaves the group by itself (design: "Translate separately").

/** The built-in views (tabs). The first is the default of a request that names none. */
export const TRANSLATION_VIEWS = [
  'to-translate',
  'needs-approval',
  'english-changed',
  'all',
  'my-edits',
  'human-review',
] as const;
export type TranslationView = (typeof TRANSLATION_VIEWS)[number];

export const TRANSLATION_SORTS = ['area', 'uses', 'updated', 'english'] as const;
export type TranslationSort = (typeof TRANSLATION_SORTS)[number];

/** The filter keys of the list, besides the view, the search text and the language. */
export const TRANSLATION_FILTER_KEYS = [
  'area',
  'kind',
  'status',
  'claim',
  'placeholders',
  'doubt',
  'unedited',
] as const;

/** The optional columns of the export, besides area, English, translation, uses and status. */
export const TRANSLATION_EXPORT_COLUMNS = ['key', 'updated'] as const;
export type TranslationExportColumn = (typeof TRANSLATION_EXPORT_COLUMNS)[number];

/** One key of a row, with the version the translator saw (0 when nothing is saved yet). */
export interface TranslationGroupKey {
  readonly key: string;
  readonly version: number;
}

/** What the reader of an AI draft is told; null for every other text, also an approved one. */
export interface AiDraftMarks {
  /** Empty: neither the checks nor the second reading found a doubt. */
  readonly doubts: readonly DraftDoubt[];
  readonly note: string | null;
}

/** One row of the list: the keys that share an English text and a translation. */
export interface TranslationGroup {
  /** The first key of the row, in key order: stable while the row's keys stay together. */
  readonly id: string;
  readonly keys: readonly TranslationGroupKey[];
  readonly kind: KeyKind;
  /** The distinct areas of the keys, in order. */
  readonly areas: readonly string[];
  readonly english: string;
  readonly status: TranslationListStatus;
  readonly text: string | null;
  readonly sensitive: boolean;
  /** How many keys (places on the site or in mails) use this text. */
  readonly uses: number;
  /** The latest save of any key of the row. */
  readonly updatedAtMs: number | null;
  readonly mine: boolean;
  readonly approvableByYou: boolean;
  readonly aiDraft: AiDraftMarks | null;
  /** The words of an AI that a person approved and nobody edited since. */
  readonly aiWords: boolean;
  /** A specialist human translator still has to look at the text; it stops nothing. */
  readonly needsHumanReview: boolean;
}

/** One key as the list joins it: the key, its English and its translation (or none). */
export interface TranslationKeyRow {
  readonly key: string;
  readonly kind: KeyKind;
  readonly area: string;
  readonly english: string;
  readonly status: TranslationListStatus;
  readonly text: string | null;
  readonly sensitive: boolean;
  readonly version: number;
  readonly updatedAtMs: number | null;
  readonly mine: boolean;
  readonly approvableByYou: boolean;
  readonly aiDraft: AiDraftMarks | null;
  /** The words of an AI that a person approved and nobody edited since. */
  readonly aiWords: boolean;
  /** A specialist human translator still has to look at the text; it stops nothing. */
  readonly needsHumanReview: boolean;
}

/** What the filter panel, the search box and the tab of a request select. */
export interface TranslationSelector {
  readonly view: TranslationView;
  readonly q: string | null;
  readonly area: string | null;
  /** Where the text is shown (the "Where" filter). */
  readonly kind: KeyKind | null;
  readonly status: TranslationListStatus | null;
  readonly claim: boolean;
  readonly placeholders: boolean;
  /** Only AI drafts with a doubt. */
  readonly doubt: boolean;
  /** Only live texts that still have the words of an AI: approved, and edited by nobody since. */
  readonly unedited: boolean;
}

/** Rows per built-in view. */
export type TranslationViewCounts = Readonly<Record<TranslationView, number>>;
