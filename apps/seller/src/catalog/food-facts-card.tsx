'use client';

import {
  Banner,
  Button,
  FoodFactsSection,
  toast,
  type FoodChange,
  type NetQuantityInput,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { CopyFoodFactsDialog } from './copy-food-facts-dialog.tsx';
import { attributeProblem, type AttributeInputs } from './draft-content.ts';
import type { DraftSaved, FormField } from './types.ts';

/**
 * The Food facts card of the product form (diet and allergen plan, DA3): the shared card of
 * packages/ui with this form's values, its refused fields and the number checks every attribute
 * field has. Shown only when the feature set holds the Food facts group.
 */
export function FoodFactsCard({
  productId,
  fields,
  inputs,
  defaultLocale,
  refused,
  issues,
  netQuantity,
  onChange,
}: {
  /** This product (left out of "Copy from another product…"); none on a product not yet saved. */
  readonly productId?: string;
  readonly fields: readonly FormField[];
  readonly inputs: AttributeInputs;
  readonly defaultLocale: string;
  readonly refused: DraftSaved['refusedFields'];
  readonly issues: readonly { readonly path: string; readonly code: string }[];
  readonly netQuantity: NetQuantityInput | null;
  readonly onChange: (changes: readonly FoodChange[]) => void;
}) {
  const t = useTranslations();
  const [copying, setCopying] = useState(false);
  /** The product the facts were last copied from: the card keeps asking for a label check. */
  const [copiedFrom, setCopiedFrom] = useState<string | null>(null);
  const [copies, setCopies] = useState(0);
  function errorOf(code: string): string | undefined {
    if (refused.some((item) => item.ref === code)) return t('catalog.edit.refused-field');
    const field = fields.find((item) => item.code === code);
    const value = inputs[code];
    if (field === undefined || typeof value !== 'string') return undefined;
    const problem = attributeProblem(field, value);
    return problem === null
      ? undefined
      : t(`catalog.edit.attribute.problem.${problem}`, { length: field.bounds.maxLength ?? 0 });
  }
  return (
    <>
      <FoodFactsSection
        fields={fields}
        values={inputs}
        defaultLocale={defaultLocale}
        issues={issues}
        netQuantity={netQuantity}
        errorOf={errorOf}
        onChange={onChange}
        tools={
          <Button variant="secondary" onClick={() => setCopying(true)}>
            {t('catalog.edit.food-copy.open')}
          </Button>
        }
        notice={
          copiedFrom === null ? null : (
            <Banner tone="attention">
              {t('catalog.edit.food-copy.copied', { name: copiedFrom })}
            </Banner>
          )
        }
        marksResetKey={copies}
      />
      {copying ? (
        <CopyFoodFactsDialog
          productId={productId ?? ''}
          foodFields={fields}
          onClose={() => setCopying(false)}
          onApply={(changes, from) => {
            setCopying(false);
            onChange(changes);
            setCopiedFrom(from);
            setCopies((value) => value + 1);
            toast.success(t('catalog.edit.food-copy.done', { name: from }));
          }}
        />
      ) : null}
    </>
  );
}
