/**
 * Where a revision's text came from (catalog design 13.1 "Provenance (R6)"; AIS-03): built by the
 * server at submit by comparing the frozen text with the texts the AI writer issued for that
 * product, never from a client flag (AC 38, 44).
 * - `typed`: no sentence of it matches a suggestion.
 * - `ai-unchanged`: it is exactly one suggestion (white space aside).
 * - `ai-edited`: it holds at least one sentence of a suggestion, but is not exactly one.
 */
export const PROVENANCE_LABELS = ['typed', 'ai-unchanged', 'ai-edited'] as const;
export type ProvenanceLabel = (typeof PROVENANCE_LABELS)[number];

/**
 * Field key (`description.<locale>`) to label. Only the fields the writer can fill have a key, and
 * only when the product had at least one suggestion; a revision without any is `null`.
 */
export type FieldProvenance = Readonly<Record<string, ProvenanceLabel>>;

const FIELD_KEY = /^description\.[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/u;

/** The stored JSON as a {@link FieldProvenance}, or null when it is absent or not that shape. */
export function parseFieldProvenance(value: unknown): FieldProvenance | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const out: Record<string, ProvenanceLabel> = {};
  for (const [key, label] of Object.entries(value)) {
    if (!FIELD_KEY.test(key)) return null;
    if (!(PROVENANCE_LABELS as readonly unknown[]).includes(label)) return null;
    out[key] = label as ProvenanceLabel;
  }
  return Object.keys(out).length === 0 ? null : out;
}
