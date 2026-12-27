'use client';

import { ListFilterPanel, type ListFilterField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { DATE_PRESETS } from '../../sales/date-presets.ts';
import { CHECKS } from '../types.ts';
import { useDifferenceText } from '../use-difference-text.ts';
import { filtersOf, type Filters } from './differences-list-types.ts';

/**
 * The filter builder: which check found it and when (a date preset on the clock of the list's zone).
 * The status is a view, so it is not a filter.
 */
export function DifferencesFilterPanel({
  filters,
  onApply,
  close,
}: {
  readonly filters: Filters;
  readonly onApply: (filters: Filters) => void;
  readonly close: () => void;
}) {
  const t = useTranslations('money-checks.list.filter');
  const ts = useTranslations('sales-lists');
  const text = useDifferenceText();
  const fields: ListFilterField[] = [
    {
      id: 'check',
      label: t('name.check'),
      options: CHECKS.map((value) => ({ value, label: text.check(value) })),
    },
    {
      id: 'found',
      label: t('name.found'),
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
