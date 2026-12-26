/**
 * The tax category of a product against the one its main category gives (ADR-0073 decision 8). Pure
 * functions shared by the product forms of both panels; the server checks the same rules again.
 */

/** The length of a reason, in characters, once its spaces are tidied. */
export const TAX_REASON_MIN = 10;
export const TAX_REASON_MAX = 500;

/** Characters a reader cannot see (controls, half characters, direction marks; not the joiners). */
const HIDDEN = /[\p{Cc}\p{Cs}]|(?![\u200c\u200d])\p{Cf}/gu;

/** Characters that take no visible place (joiners, fillers, blanks): they do not count to the minimum. */
const BLANK = /[\p{Default_Ignorable_Code_Point}\u2800]/gu;

/** A typed reason as it is stored: runs of spaces and line breaks become one space. */
export const tidyTaxReason = (reason: string): string =>
  reason.replace(/\s+/g, ' ').replace(HIDDEN, '').trim();

/** The length of a reason as it is stored, in characters. */
export const taxReasonLength = (reason: string): number => [...tidyTaxReason(reason)].length;

/** Whether a typed reason is long enough and not too long. */
export function taxReasonFits(reason: string): boolean {
  const seen = [...tidyTaxReason(tidyTaxReason(reason).replace(BLANK, ''))].length;
  return seen >= TAX_REASON_MIN && taxReasonLength(reason) <= TAX_REASON_MAX;
}

/** The parts of a product version that decide its tax category. */
export interface TaxBasis {
  readonly taxCategoryCode: string;
  /** The first category of the product; null when it has none. */
  readonly mainCategoryId: string | null;
}

/** What a category gives a new product: a tax category code, or null when it must be chosen. */
export type CategoryTaxDefault = string | null;

/** The value the main category gives, from the category list of a form. */
export function categoryTaxDefault(
  categories: readonly {
    readonly categoryId: string;
    /** Absent in the answer of an older API: read as "must be chosen". */
    readonly taxCategoryCode?: string | null;
  }[],
  mainCategoryId: string | null | undefined,
): CategoryTaxDefault {
  return (
    categories.find((category) => category.categoryId === mainCategoryId)?.taxCategoryCode ?? null
  );
}

/**
 * The tax category after the main category changed. It follows the category while it is empty or
 * still what the old category gave; a value somebody chose stays, and so does the value of a
 * product that was published before.
 */
export function followCategoryTax(input: {
  readonly value: string;
  readonly before: CategoryTaxDefault;
  readonly after: CategoryTaxDefault;
  readonly everPublished: boolean;
}): string {
  const { value, before, after, everPublished } = input;
  if (everPublished || (value !== '' && value !== before)) return value;
  return after ?? '';
}

export interface TaxChoice {
  /** The product carries another tax category than its category gives. */
  readonly differs: boolean;
  /** A reason must be written before the product is submitted. */
  readonly reasonRequired: boolean;
  /** Nothing about the reason keeps the product from being submitted. */
  readonly reasonReady: boolean;
}

/**
 * Whether the choice needs a reason. A product published with this tax category in this main
 * category is not asked again: a changed category value never blocks an existing product.
 */
export function taxChoiceOf(input: {
  readonly current: TaxBasis;
  readonly published: TaxBasis | null;
  readonly categoryDefault: CategoryTaxDefault;
  readonly reason: string;
}): TaxChoice {
  const { current, published, categoryDefault, reason } = input;
  const differs =
    current.taxCategoryCode !== '' &&
    categoryDefault !== null &&
    categoryDefault !== current.taxCategoryCode;
  if (!differs) return { differs, reasonRequired: false, reasonReady: true };
  const unchanged =
    published !== null &&
    published.taxCategoryCode === current.taxCategoryCode &&
    published.mainCategoryId === current.mainCategoryId;
  const blank = tidyTaxReason(reason) === '';
  return {
    differs,
    reasonRequired: !unchanged,
    reasonReady: blank ? unchanged : taxReasonFits(reason),
  };
}
