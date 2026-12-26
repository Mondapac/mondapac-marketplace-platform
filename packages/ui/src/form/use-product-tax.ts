'use client';

import { useState } from 'react';
import {
  categoryTaxDefault,
  followCategoryTax,
  taxChoiceOf,
  tidyTaxReason,
  type CategoryTaxDefault,
  type TaxChoice,
} from './tax-choice.ts';

type Content = Readonly<Record<string, unknown>> | undefined;

const textOf = (content: Content, key: string): string => {
  const raw = content?.[key];
  return typeof raw === 'string' ? raw : '';
};

const mainCategoryOf = (content: Content): string | null => {
  const raw = content?.['categoryIds'];
  const first: unknown = Array.isArray(raw) ? raw[0] : undefined;
  return typeof first === 'string' ? first : null;
};

export interface ProductTax {
  readonly value: string;
  readonly reason: string;
  /** What the main category gives now; null when it gives nothing or none is chosen. */
  readonly categoryDefault: CategoryTaxDefault;
  readonly choice: TaxChoice;
  /** The form opened with the category's value in an empty draft, so it has something to save. */
  readonly prefilled: boolean;
  /** The reason the draft keeps: only while the value differs from the category's. */
  readonly draftReason: string;
  readonly setValue: (code: string) => void;
  readonly setReason: (reason: string) => void;
  /** The category list changed: the value follows a new main category while nobody chose one. */
  readonly categoriesChanged: (ids: readonly string[]) => void;
}

/** The tax category part of a product form: its value, its reason and what the category gives. */
export function useProductTax({
  categories,
  categoryIds,
  draft,
  published,
  everPublished,
}: {
  readonly categories: readonly {
    readonly categoryId: string;
    readonly taxCategoryCode?: string | null;
  }[];
  readonly categoryIds: readonly string[];
  /** The saved draft. */
  readonly draft: Content;
  /** The published version as it was read; undefined when there is none. */
  readonly published: Content;
  readonly everPublished: boolean;
}): ProductTax {
  const main = categoryIds[0] ?? null;
  const categoryDefault = categoryTaxDefault(categories, main);
  const [saved] = useState(() => textOf(draft, 'taxCategoryCode'));
  const [start] = useState(() =>
    saved === '' && !everPublished ? (categoryDefault ?? '') : saved,
  );
  const [value, setValue] = useState(start);
  const [reason, setReason] = useState(() => textOf(draft, 'taxReason'));
  const choice = taxChoiceOf({
    current: { taxCategoryCode: value, mainCategoryId: main },
    published:
      published === undefined
        ? null
        : {
            taxCategoryCode: textOf(published, 'taxCategoryCode'),
            mainCategoryId: mainCategoryOf(published),
          },
    categoryDefault,
    reason,
  });
  return {
    value,
    reason,
    categoryDefault,
    choice,
    prefilled: start !== saved,
    draftReason: choice.differs ? tidyTaxReason(reason) : '',
    setValue,
    setReason,
    categoriesChanged: (ids) =>
      setValue(
        followCategoryTax({
          value,
          before: categoryDefault,
          after: categoryTaxDefault(categories, ids[0]),
          everPublished,
        }),
      ),
  };
}
