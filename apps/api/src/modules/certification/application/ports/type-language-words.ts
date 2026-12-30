import type { CertificationTypeCode } from '../../domain/claim-types';

/** What one language says about one certification type: its name, what it means, its claim words. */
export interface TypeLanguageWords {
  readonly name: string;
  readonly customerDescription: string;
  readonly claimTerms: readonly string[];
}

/**
 * The checked-in words of the certification types per language (`config/certification-seed/languages/`).
 * AI wrote them and two readers checked them (ADR-0068 decision 5): a language without a file, or a type
 * the file does not name, has none.
 */
export interface TypeLanguageWordsSource {
  /** Null when there is no file for the language. */
  words(language: string): ReadonlyMap<CertificationTypeCode, TypeLanguageWords> | null;
}

export const TYPE_LANGUAGE_WORDS = Symbol('CERTIFICATION_TYPE_LANGUAGE_WORDS');
