'use client';

import { ListFilterPanel, type ListFilterField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { DATE_PRESETS } from '../date-presets.ts';
import { useListWords } from './shipments-t.ts';
import {
  ATTENTIONS,
  CANCEL_KINDS,
  DELIVERY_METHODS,
  filterFieldsOf,
  filtersOf,
  type FilterField,
  type Filters,
  type Scope,
  type Tab,
} from './shipments-types.ts';

/**
 * The filter builder: Delivery method, Delivery problem, Cancelled by, Paid and Shipped, each one select (the
 * dates are presets, worked out on the clock of the list's zone). On the Needs attention tab
 * "Any problem" is the tab itself, so the problem field offers the three codes only; on the Pickup
 * waiting tab the method is the tab itself, so the method field is not offered.
 */
export function ShipmentsFilterPanel({
  scope = 'courier',
  filters,
  tab,
  onApply,
  close,
}: {
  readonly scope?: Scope;
  readonly filters: Filters;
  readonly tab: Tab;
  readonly onApply: (filters: Filters) => void;
  readonly close: () => void;
}) {
  const t = useListWords(scope);
  const ts = useTranslations('sales-lists');
  const to = useTranslations('orders');
  const options = (field: FilterField): ListFilterField['options'] => {
    switch (field) {
      case 'deliveryMethod':
        // A pickup has no courier: the courier tabs never show one.
        return DELIVERY_METHODS.filter((value) => value !== 'pickup').map((value) => ({
          value,
          label: to(`delivery-method.${value}`),
        }));
      case 'attention':
        return ATTENTIONS.filter((value) => tab !== 'courier-problems' || value !== 'any').map(
          (value) => ({
            value,
            label: t(`problem-filter.${value}`),
          }),
        );
      case 'cancelKind':
        return CANCEL_KINDS.map((value) => ({ value, label: t(`cancel-kind.${value}`) }));
      case 'paid':
      case 'shipped':
        return DATE_PRESETS.map((value) => ({ value, label: ts(`date-preset.${value}`) }));
    }
  };
  const fields: ListFilterField[] = filterFieldsOf(scope).map((field) => ({
    id: field,
    label: t(`filter.name.${field}`),
    options: options(field),
  }));
  return (
    <ListFilterPanel
      fields={fields}
      values={filters as Readonly<Record<string, string>>}
      labels={{
        title: t('filter.title'),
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
