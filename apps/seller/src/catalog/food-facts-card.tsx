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
import { useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { CategoryPresetLine } from './category-preset-line.tsx';
import { CopyFoodFactsDialog } from './copy-food-facts-dialog.tsx';
import { attributeProblem, type AttributeInputs } from './draft-content.ts';
import { useFoodFactsCopy } from './form-copy.ts';
import { FoodVerificationLine } from './food-verification.tsx';
import { ReadFoodLabelDialog } from './read-food-label-dialog.tsx';
import {
  marksAfterEdit,
  NO_LABEL_MARKS,
  type LabelMarks,
  type LabelReadStatus,
} from './read-food-label.ts';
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
  csrfToken,
  categoryIds = [],
  categoryName = (id) => id,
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
  readonly csrfToken: string;
  /** The categories of this product: their allergen presets are offered as a starting point. */
  readonly categoryIds?: readonly string[];
  readonly categoryName?: (categoryId: string) => string;
  readonly onChange: (changes: readonly FoodChange[]) => void;
}) {
  const t = useTranslations();
  const copy = useFoodFactsCopy();
  const [copying, setCopying] = useState(false);
  /** The product the facts were last copied from: the card keeps asking for a label check. */
  const [copiedFrom, setCopiedFrom] = useState<string | null>(null);
  const [copies, setCopies] = useState(0);
  /** "Read from label photo…" is offered only while the API says it is on for this seller. */
  const [reader, setReader] = useState<LabelReadStatus | null>(null);
  const [reading, setReading] = useState(false);
  const [labelMarks, setLabelMarks] = useState<LabelMarks>(NO_LABEL_MARKS);
  useEffect(() => {
    let live = true;
    void callApi<LabelReadStatus>('GET', 'catalog/seller/food-facts/label-read').then((result) => {
      if (live)
        setReader(
          result?.ok === true && typeof result.body?.available === 'boolean' ? result.body : null,
        );
    });
    return () => {
      live = false;
    };
  }, []);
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
        onChange={(changes) => {
          setLabelMarks((marks) => marksAfterEdit(marks, inputs, changes));
          onChange(changes);
        }}
        fromLabel={labelMarks}
        tools={
          <div className="flex flex-wrap gap-2">
            {reader?.available === true ? (
              <Button variant="secondary" onClick={() => setReading(true)}>
                {t('catalog.edit.food-label.open')}
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => setCopying(true)}>
              {t('catalog.edit.food-copy.open')}
            </Button>
          </div>
        }
        notice={
          <>
            {copiedFrom === null ? null : (
              <Banner tone="attention">
                {t('catalog.edit.food-copy.copied', { name: copiedFrom })}
              </Banner>
            )}
            <CategoryPresetLine
              categoryIds={categoryIds}
              nameOf={categoryName}
              foodFields={fields}
              current={{
                contains: Array.isArray(inputs['food-contains'])
                  ? (inputs['food-contains'] as string[])
                  : [],
                mayContain: Array.isArray(inputs['food-may-contain'])
                  ? (inputs['food-may-contain'] as string[])
                  : [],
              }}
              onApply={(changes) => {
                onChange(changes);
                // The allergens are the seller's to check again; other "Read from label" marks stay.
                setLabelMarks((marks) => ({ ...marks, allergens: [] }));
              }}
            />
            {productId === undefined ? null : (
              <FoodVerificationLine productId={productId} csrfToken={csrfToken} />
            )}
          </>
        }
        marksResetKey={copies}
        copy={copy}
      />
      {reading ? (
        <ReadFoodLabelDialog
          foodFields={fields}
          defaultLocale={defaultLocale}
          csrfToken={csrfToken}
          current={{
            contains: Array.isArray(inputs['food-contains'])
              ? (inputs['food-contains'] as string[])
              : [],
            mayContain: Array.isArray(inputs['food-may-contain'])
              ? (inputs['food-may-contain'] as string[])
              : [],
          }}
          onClose={() => setReading(false)}
          onApply={(application) => {
            setReading(false);
            onChange(application.changes);
            setLabelMarks(application.marks);
            toast.success(t('catalog.edit.food-label.done'));
          }}
        />
      ) : null}
      {copying ? (
        <CopyFoodFactsDialog
          productId={productId ?? ''}
          foodFields={fields}
          onClose={() => setCopying(false)}
          onApply={(changes, from) => {
            setCopying(false);
            onChange(changes);
            setLabelMarks(NO_LABEL_MARKS);
            setCopiedFrom(from);
            setCopies((value) => value + 1);
            toast.success(t('catalog.edit.food-copy.done', { name: from }));
          }}
        />
      ) : null}
    </>
  );
}
