import type { TaxRuleBody, TaxRuleChoice } from './types.ts';

// The pure part of a category's tax rule (tax section PR 1.3; ADR-0073 decision 8): the choices of
// the row and what each would do. A null code always reads "the seller must choose".

export const PARENT = 'parent';
export const SELLER_CHOOSES = 'seller-chooses';
const CODE = 'code:';

/** The radio of a tax category code. */
export const radioOf = (code: string): string => `${CODE}${code}`;

/** The radio that stands for what is saved; '' for a department that was never set. */
export function savedRadio(view: TaxRuleBody): string {
  const { choice, taxCategoryCode } = view.own;
  if (choice === 'tax-category' && taxCategoryCode !== null) return radioOf(taxCategoryCode);
  if (choice === 'seller-chooses') return SELLER_CHOOSES;
  return view.parent === null ? '' : PARENT;
}

/** What the draft request says for a radio. */
export function choiceOf(radio: string): {
  readonly choice: TaxRuleChoice;
  readonly taxCategoryCode?: string;
} {
  if (radio === PARENT) return { choice: 'parent' };
  if (radio.startsWith(CODE))
    return { choice: 'tax-category', taxCategoryCode: radio.slice(CODE.length) };
  return { choice: 'seller-chooses' };
}

/** What a new product starts with under a radio; null when the seller must choose. */
export function codeOf(view: TaxRuleBody, radio: string): string | null {
  if (radio === PARENT) return view.parent?.taxCategoryCode ?? null;
  return radio.startsWith(CODE) ? radio.slice(CODE.length) : null;
}

/** Published products that carry another tax than a radio gives; none when the seller chooses. */
export function willDiffer(view: TaxRuleBody, radio: string): number {
  const code = codeOf(view, radio);
  if (code === null) return 0;
  return view.products
    .filter((entry) => entry.taxCategoryCode !== code)
    .reduce((sum, entry) => sum + entry.products, 0);
}
