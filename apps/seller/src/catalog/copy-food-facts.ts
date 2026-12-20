import { attributeInputsOf } from './draft-content.ts';
import type { FormField, ProductView } from './types.ts';

/** One change the Food facts card applies: the value of one attribute, or none (cleared). */
export interface CopiedFoodChange {
  readonly code: string;
  readonly value:
    string | boolean | readonly string[] | Readonly<Record<string, string>> | undefined;
}

/**
 * The content to copy food facts from: the seller's working copy, else the live revision, else
 * the one in review (the newest the seller wrote).
 */
export function sourceContentOf(
  product: Pick<ProductView, 'workingCopy' | 'published' | 'pending'>,
): Readonly<Record<string, unknown>> | undefined {
  return product.workingCopy?.content ?? product.pending?.content ?? product.published?.content;
}

/**
 * The changes that give this form the other product's food facts (diet and allergen DA3, "copy
 * from a similar product"): every Food facts field of this form, set to the other product's value
 * or cleared when it has none, so nothing of the old facts stays mixed in. `null` when the other
 * product records no food fact at all (nothing to copy).
 */
export function copiedFoodChanges(
  content: Readonly<Record<string, unknown>> | undefined,
  foodFields: readonly FormField[],
): CopiedFoodChange[] | null {
  const inputs = attributeInputsOf(content, foodFields);
  const changes = foodFields.map((field) => ({
    code: field.code,
    value: inputs[field.code],
  }));
  return changes.some((change) => change.value !== undefined) ? changes : null;
}
