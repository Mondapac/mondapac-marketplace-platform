import { createHash } from 'node:crypto';
import type { FieldProvenance, ProvenanceLabel } from '../../domain/field-provenance';
import type { RevisionText } from '../../domain/revision-content';
import type { SuggestionFingerprint } from '../ports/ai-listing-suggestion.repository';

/**
 * Fingerprints of an issued text and the comparison a submit makes with them (catalog design 13.1
 * "Provenance (R6)", data design 3.25). Only hashes are kept, never the text (R12).
 *
 * - The whole text: Unicode NFC, every run of white space (line breaks included) folded to one
 *   space, trimmed. Equal whole hashes mean the seller used the suggestion as it was.
 * - Each sentence of at least {@link MIN_SENTENCE_CHARS} characters: the same folding, lower-cased.
 *   A frozen text that holds one of them used the suggestion and changed it (an edit, or the
 *   suggestion added below typed text). Shorter sentences ("Enjoy.") would match typed text by
 *   chance, so they do not count.
 */
export const MIN_SENTENCE_CHARS = 20;
/** At most this many sentence fingerprints per suggestion (data design 3.25 CHECK). */
export const MAX_SENTENCE_FINGERPRINTS = 100;
/** The submit compares with at most this many of the product's latest suggestions. */
export const MAX_COMPARED_SUGGESTIONS = 500;

const sha256 = (text: string): Uint8Array =>
  new Uint8Array(createHash('sha256').update(text, 'utf8').digest());

const fold = (text: string): string => text.normalize('NFC').replace(/\s+/gu, ' ').trim();

/** The sentences of a text: paragraphs and lines first, then after `.`, `!`, `?` or `…`. */
function sentencesOf(text: string): string[] {
  return text
    .normalize('NFC')
    .split(/\n+/u)
    .flatMap((line) => line.split(/(?<=[.!?…])\s+/u))
    .map((sentence) => fold(sentence).toLowerCase())
    .filter((sentence) => sentence.length >= MIN_SENTENCE_CHARS);
}

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

export function fingerprintOf(text: string): SuggestionFingerprint {
  const seen = new Set<string>();
  const sentences: Uint8Array[] = [];
  for (const sentence of sentencesOf(text)) {
    const hash = sha256(sentence);
    const key = hex(hash);
    if (seen.has(key)) continue;
    seen.add(key);
    sentences.push(hash);
    if (sentences.length === MAX_SENTENCE_FINGERPRINTS) break;
  }
  return { whole: sha256(fold(text)), sentences };
}

/** The label of one frozen text against the product's suggestions. */
export function labelOf(
  text: string,
  suggestions: readonly SuggestionFingerprint[],
): ProvenanceLabel {
  const whole = hex(sha256(fold(text)));
  if (suggestions.some((suggestion) => hex(suggestion.whole) === whole)) return 'ai-unchanged';
  const issued = new Set(suggestions.flatMap((suggestion) => suggestion.sentences.map(hex)));
  if (issued.size === 0) return 'typed';
  return sentencesOf(text).some((sentence) => issued.has(hex(sha256(sentence))))
    ? 'ai-edited'
    : 'typed';
}

/**
 * The provenance of a frozen revision's descriptions: one key per locale whose description is
 * filled. Null when the product never had a suggestion (nothing to compare with: the reviewer
 * sees no label), or when no description is filled.
 */
export function provenanceOf(
  texts: Readonly<Record<string, RevisionText>>,
  suggestions: readonly SuggestionFingerprint[],
): FieldProvenance | null {
  if (suggestions.length === 0) return null;
  const out: Record<string, ProvenanceLabel> = {};
  for (const locale of Object.keys(texts).sort()) {
    const description = texts[locale]?.description ?? null;
    if (description === null || description.trim() === '') continue;
    out[`description.${locale}`] = labelOf(description, suggestions);
  }
  return Object.keys(out).length === 0 ? null : out;
}
