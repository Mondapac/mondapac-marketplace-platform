'use client';

import { ListFilterPanel, type ListFilterField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { DATE_PRESETS } from '../../sales/date-presets.ts';
import { OWNER_TYPES, POST_KINDS } from '../types.ts';
import { FEATURED_VALUES, filtersOf, type Filters } from './posts-list-types.ts';
import type { PostsTaxonomy } from './posts-taxonomy.ts';

/**
 * The choices of an id field, with the chosen one kept even when it is no longer a choice (an
 * archived category, say), so the panel never drops a condition the admin did not remove.
 */
function withChosen(
  choices: readonly { readonly value: string; readonly label: string }[],
  chosen: string | undefined,
  name: string | null,
) {
  if (chosen === undefined || choices.some((choice) => choice.value === chosen)) return choices;
  return [...choices, { value: chosen, label: name ?? chosen }];
}

/**
 * The filter builder: the type, the category (a top category takes in its subcategories), a tag,
 * who wrote the post, whether it is featured, and when it last changed (a date preset on the clock
 * of the list's zone). A field with no choice (no category or tag yet) is left out.
 */
export function PostsFilterPanel({
  filters,
  taxonomy,
  onApply,
  close,
}: {
  readonly filters: Filters;
  readonly taxonomy: PostsTaxonomy;
  readonly onApply: (filters: Filters) => void;
  readonly close: () => void;
}) {
  const t = useTranslations('blog.list.filter');
  const ts = useTranslations('sales-lists');
  const categories = withChosen(
    taxonomy.categories,
    filters.category,
    taxonomy.categoryName(filters.category),
  );
  const tags = withChosen(
    taxonomy.tags,
    filters.tag,
    filters.tag === undefined ? null : taxonomy.tagName(filters.tag),
  );
  const fields: ListFilterField[] = [
    {
      id: 'kind',
      label: t('name.kind'),
      options: POST_KINDS.map((value) => ({ value, label: t(`kind.${value}`) })),
    },
    ...(categories.length === 0
      ? []
      : [{ id: 'category', label: t('name.category'), options: categories }]),
    ...(tags.length === 0 ? [] : [{ id: 'tag', label: t('name.tag'), options: tags }]),
    {
      id: 'owner',
      label: t('name.owner'),
      options: OWNER_TYPES.map((value) => ({ value, label: t(`owner.${value}`) })),
    },
    {
      id: 'featured',
      label: t('name.featured'),
      options: FEATURED_VALUES.map((value) => ({ value, label: t(`featured.${value}`) })),
    },
    {
      id: 'updated',
      label: t('name.updated'),
      options: DATE_PRESETS.map((value) => ({ value, label: ts(`date-preset.${value}`) })),
    },
  ];
  return (
    <ListFilterPanel
      fields={fields}
      values={filters as Readonly<Record<string, string>>}
      labels={{
        title: t('title'),
        matchAll: ts('filter.match-all'),
        field: ts('filter.field'),
        fieldPlaceholder: ts('filter.field-placeholder'),
        is: ts('filter.is'),
        value: ts('filter.value'),
        valuePlaceholder: ts('filter.value-placeholder'),
        remove: ts('filter.remove'),
        add: ts('filter.add'),
        cancel: ts('filter.cancel'),
        apply: ts('filter.apply'),
      }}
      onApply={(values) => onApply(filtersOf(values))}
      close={close}
    />
  );
}
