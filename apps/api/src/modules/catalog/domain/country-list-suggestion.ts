import { countryListValueOf, ORIGIN_ATTRIBUTE } from './iso-countries';

/** A value the form offers in place of one the field no longer reads, for the seller to confirm. */
export interface ValueSuggestion {
  /** The attribute code. */
  readonly code: string;
  /** The stored text the suggestion was made from. */
  readonly from: string;
  /**
   * The value of the field's list it stands for, or null when the text names none: the form then
   * clears the field (a value off the list would be refused at submit) and says why.
   */
  readonly value: string | null;
}

/** What the suggestion needs of a form field. */
export interface SuggestionField {
  readonly code: string;
  readonly dataType: string;
  readonly options: readonly { readonly code: string }[];
}

/**
 * The suggestions for a product's form (core group plan, phase 3): a country of origin stored as
 * free text before the field became the country list, and that names a value of that list
 * (`countryListValueOf`), is offered as that value. Nothing is written: the form shows the value
 * chosen with the text it came from, and it takes effect only when the seller (or the admin, on a
 * platform product) saves and submits. A text that names no value of the list gives a suggestion
 * with no value, so the form clears the field instead of sending a value the submit refuses (review
 * S1 on PR 1833). A value already on the list gives none.
 */
export function countryListSuggestions(
  fields: readonly SuggestionField[],
  content: Readonly<Record<string, unknown>> | null | undefined,
): readonly ValueSuggestion[] {
  const stored = content?.['attributeValues'];
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return [];
  const field = fields.find((candidate) => candidate.code === ORIGIN_ATTRIBUTE);
  if (field === undefined || field.dataType !== 'select') return [];
  const raw = (stored as Record<string, unknown>)[ORIGIN_ATTRIBUTE];
  if (typeof raw !== 'string') return [];
  const codes = new Set(field.options.map((option) => option.code));
  if (codes.has(raw)) return [];
  const value = countryListValueOf(raw);
  return [
    { code: ORIGIN_ATTRIBUTE, from: raw, value: value !== null && codes.has(value) ? value : null },
  ];
}
