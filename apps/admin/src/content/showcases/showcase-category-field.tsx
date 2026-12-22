'use client';

import type { SearchSelectOption } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { CategoryChoices } from '../../catalog/product-form/category-choices.ts';
import { shortId } from '../../shared/short-id.ts';
import { PickerField, type PickerFieldProps } from './picker-field.tsx';

/**
 * Categories an admin picks from the category list, each with the path above it: the chosen
 * categories of a category showcase, or (with `max` 1) the one its products come from. The editor
 * loads the list. See {@link PickerField}.
 */
export function ShowcaseCategoryField({
  categories,
  onRetry,
  ...field
}: Omit<PickerFieldProps, 'kind' | 'source'> & {
  readonly categories: CategoryChoices;
  /** Reads the category list again after a failure. */
  readonly onRetry: () => void;
}) {
  const t = useTranslations('content.showcases.editor.items');
  const choices = categories.state === 'ready' ? categories.choices : [];
  const offered: SearchSelectOption[] = choices.map((choice) => ({
    value: choice.id,
    label: choice.name,
    ...(choice.path.length > 1 ? { description: choice.path.slice(0, -1).join(' › ') } : {}),
    ...(choice.status === 'hidden' ? { note: t('not-shown') } : {}),
  }));
  const known = new Map(offered.map((option) => [option.value, option]));

  return (
    <PickerField
      {...field}
      kind="category"
      source={{
        optionOf: (id) =>
          known.get(id) ?? {
            value: id,
            label: t('category.unnamed', { id: shortId(id) }),
            ...(categories.state === 'ready' ? { note: t('not-shown') } : {}),
          },
        offered,
        loading: categories.state === 'loading' || categories.state === 'idle',
        failed: categories.state === 'failed' ? { text: t('category.failed'), onRetry } : undefined,
      }}
    />
  );
}
