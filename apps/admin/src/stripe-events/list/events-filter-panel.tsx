'use client';

import { ListFilterPanel, type ListFilterField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { DATE_PRESETS } from '../../sales/date-presets.ts';
import { KINDS } from '../types.ts';
import { useEventText } from '../use-event-text.ts';
import { filtersOf, type Filters } from './events-list-types.ts';

/**
 * The filter builder: what it is about and when it was received (a date preset on the clock of the list's zone).
 * The state is a view, so it is not a filter.
 */
export function EventsFilterPanel({
  filters,
  onApply,
  close,
}: {
  readonly filters: Filters;
  readonly onApply: (filters: Filters) => void;
  readonly close: () => void;
}) {
  const t = useTranslations('stripe-events.list.filter');
  const ts = useTranslations('sales-lists');
  const text = useEventText();
  const fields: ListFilterField[] = [
    {
      id: 'kind',
      label: t('name.kind'),
      options: KINDS.map((value) => ({ value, label: text.kind(value) })),
    },
    {
      id: 'received',
      label: t('name.received'),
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
