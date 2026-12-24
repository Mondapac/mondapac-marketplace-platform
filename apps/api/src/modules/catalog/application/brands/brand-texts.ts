import { createHash } from 'node:crypto';
import type { BrandState } from '../../domain/brand';
import type { BrandTextMark, BrandTextRecord } from '../ports/brand.reader';

/** What a translation is worth today: made from the present source text, or from an older one. */
export type BrandTextStatus = 'translated' | 'needs-update';

/** One translation as the admin brand page shows it. A language without one has no entry. */
export interface BrandTextView {
  readonly locale: string;
  readonly summary: string;
  readonly status: BrandTextStatus;
  /** The source text it was made from; equal to the brand's own when it is up to date. */
  readonly sourceFingerprint: string;
  readonly updatedAt: string;
}

/** How many languages have an up-to-date translation, of those the Market writes texts in. */
export interface BrandTranslationCounts {
  readonly done: number;
  /** The Market's writable languages without the brand's source language. */
  readonly total: number;
}

type Source = Pick<BrandState, 'summary' | 'summaryLocale'>;

/**
 * The fingerprint of a brand's source text (SHA-256, hex): the text and its language, so a
 * translation knows which text it was made from without a copy of it. Only the server makes it; the
 * panel sends back one it was given.
 */
export function brandSourceFingerprint(brand: Source): string {
  return createHash('sha256')
    .update(`${brand.summaryLocale}\n${brand.summary ?? ''}`, 'utf8')
    .digest('hex');
}

export function brandTextViewOf(text: BrandTextRecord, brand: Source): BrandTextView {
  return {
    locale: text.locale,
    summary: text.summary,
    status:
      text.sourceFingerprint === brandSourceFingerprint(brand) ? 'translated' : 'needs-update',
    sourceFingerprint: text.sourceFingerprint,
    updatedAt: text.updatedAt.toString(),
  };
}

/**
 * "2 of 3 translated": the source language is not counted, a translation that needs an update is
 * not done, and a translation in a language the Market no longer writes in counts nowhere.
 */
export function brandTranslationCounts(
  brand: Source,
  texts: readonly BrandTextMark[],
  writable: readonly string[],
): BrandTranslationCounts {
  const wanted = writable.filter((locale) => locale !== brand.summaryLocale);
  const current = brandSourceFingerprint(brand);
  const done = wanted.filter((locale) =>
    texts.some((text) => text.locale === locale && text.sourceFingerprint === current),
  );
  return { done: done.length, total: wanted.length };
}
