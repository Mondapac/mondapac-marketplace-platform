/**
 * The tax category of a product against the one its catalogue category gives (ADR-0073 decision 8;
 * tax section PR 1.4). The category gives a starting value; the author may choose another one and
 * then writes why, for the reviewer. The value of a stored product never changes by itself.
 */

/** The length of a reason, in characters, once its spaces are tidied. */
export const TAX_REASON_MIN = 10;
export const TAX_REASON_MAX = 500;

/**
 * What the category gave when a revision was submitted. A null code means the author had to
 * choose. A revision without one (stored before this record, or not a submit) shows as unknown.
 */
export interface TaxDefaultSeen {
  readonly taxCategoryCode: string | null;
}

/** A character a reader cannot see: controls, half characters, direction marks; not the joiners. */
const HIDDEN = /[\p{Cc}\p{Cs}]|(?![\u200c\u200d])\p{Cf}/u;

/** Characters that take no visible place (joiners, fillers, blanks): they do not make a reason longer. */
const BLANK = /[\p{Default_Ignorable_Code_Point}\u2800]/gu;

export type TaxReason =
  | { readonly ok: true; readonly reason: string | null }
  | { readonly ok: false; readonly code: 'invalid' };

/**
 * A typed reason, tidied: runs of spaces and line breaks become one space. Blank is no reason;
 * a reason that is too short, too long or holds an unseen character is invalid.
 */
export function taxReasonOf(raw: unknown): TaxReason {
  if (raw === undefined || raw === null) return { ok: true, reason: null };
  if (typeof raw !== 'string') return { ok: false, code: 'invalid' };
  const reason = raw.replace(/\s+/g, ' ').trim();
  if (reason === '') return { ok: true, reason: null };
  const seen = [...reason.replace(BLANK, '').replace(/\s+/g, ' ').trim()].length;
  return HIDDEN.test(reason) || seen < TAX_REASON_MIN || [...reason].length > TAX_REASON_MAX
    ? { ok: false, code: 'invalid' }
    : { ok: true, reason };
}

/** Whether a product carries another tax category than the one its category gives. */
export const taxDiffers = (taxCategoryCode: string, categoryDefault: string | null): boolean =>
  categoryDefault !== null && categoryDefault !== taxCategoryCode;

/** The parts of the published revision that decided its tax category. */
interface TaxBasis {
  readonly taxCategoryCode: string;
  readonly categoryIds: readonly string[];
}

/**
 * The reason a revision keeps, or what is wrong with it. It is asked for only when the tax
 * category differs from the category's, and dropped when it does not. A product that is already
 * published with this tax category in this main category is not asked again: a changed rule never
 * blocks an existing product, and its earlier reason stays.
 */
export function revisionTaxReason(input: {
  readonly content: TaxBasis;
  readonly published: TaxBasis | null;
  readonly categoryDefault: string | null;
  readonly rawReason: unknown;
}):
  | { readonly ok: true; readonly reason: string | null }
  | { readonly ok: false; readonly code: 'required' | 'invalid' } {
  const { content, published, categoryDefault } = input;
  if (!taxDiffers(content.taxCategoryCode, categoryDefault)) return { ok: true, reason: null };
  const parsed = taxReasonOf(input.rawReason);
  if (!parsed.ok || parsed.reason !== null) return parsed;
  const unchanged =
    published !== null &&
    published.taxCategoryCode === content.taxCategoryCode &&
    published.categoryIds[0] === content.categoryIds[0];
  return unchanged ? parsed : { ok: false, code: 'required' };
}
