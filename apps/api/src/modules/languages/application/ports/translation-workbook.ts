/** What the translation file holds, as text: the adapter owns the file format. */
export interface TranslationWorkbookContent {
  /** The English name of the language: the sheet's name and the translation column's header. */
  readonly languageName: string;
  /** Whether the translation column is read right to left. */
  readonly rightToLeft: boolean;
  /** The header row, then one row per key: every cell is text. */
  readonly rows: readonly (readonly string[])[];
  /** The lines of the "Read me" sheet. */
  readonly readMe: readonly string[];
}

/** Writes the translator's XLSX file (language module design 6.1). */
export interface TranslationWorkbookWriter {
  build(content: TranslationWorkbookContent): Promise<Uint8Array>;
}

export const TRANSLATION_WORKBOOK_WRITER = Symbol('TRANSLATION_WORKBOOK_WRITER');

/** The XLSX parser of the translation import (the shared, isolated, hardened one). */
export const TRANSLATION_FILE_PARSER = Symbol('TRANSLATION_FILE_PARSER');
