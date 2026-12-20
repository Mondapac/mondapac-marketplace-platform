'use client';

import { FoodFactsSection, type FoodChange, type NetQuantityInput } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { attributeProblem, type AttributeInputs } from './draft-content.ts';
import type { DraftSaved, FormField } from './types.ts';

/**
 * The Food facts card of the platform product form (diet and allergen plan, DA3): the shared card
 * of packages/ui with this form's values, its refused fields and the number checks every attribute
 * field has. Shown only when the feature set holds the Food facts group.
 */
export function FoodFactsCard({
  fields,
  inputs,
  defaultLocale,
  refused,
  issues,
  netQuantity,
  onChange,
}: {
  readonly fields: readonly FormField[];
  readonly inputs: AttributeInputs;
  readonly defaultLocale: string;
  readonly refused: DraftSaved['refusedFields'];
  readonly issues: readonly { readonly path: string; readonly code: string }[];
  readonly netQuantity: NetQuantityInput | null;
  readonly onChange: (changes: readonly FoodChange[]) => void;
}) {
  const t = useTranslations('catalog.productForm');
  function errorOf(code: string): string | undefined {
    if (refused.some((item) => item.ref === code)) return t('refused-field');
    const field = fields.find((item) => item.code === code);
    const value = inputs[code];
    if (field === undefined || typeof value !== 'string') return undefined;
    const problem = attributeProblem(field, value);
    return problem === null
      ? undefined
      : t(`attribute.problem.${problem}`, { length: field.bounds.maxLength ?? 0 });
  }
  return (
    <FoodFactsSection
      fields={fields}
      values={inputs}
      defaultLocale={defaultLocale}
      issues={issues}
      netQuantity={netQuantity}
      errorOf={errorOf}
      onChange={onChange}
    />
  );
}
