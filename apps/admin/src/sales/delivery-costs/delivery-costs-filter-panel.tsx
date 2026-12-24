'use client';

import { ListFilterPanel, type ListFilterField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import {
  COST_FILTERS,
  COST_STATUSES,
  DELIVERY_METHODS,
  FILTER_FIELDS,
  FLEETS,
  FREE_DELIVERY,
  NOT_RECORDED,
  filtersOf,
  type FilterField,
  type Filters,
} from './delivery-costs-types.ts';
import { PaidDaysControl } from './paid-days-control.tsx';

/** The filter builder: each field has one value; Paid also takes a range of days. */
export function DeliveryCostsFilterPanel({
  filters,
  states,
  today,
  costsAvailable,
  onApply,
  close,
}: {
  readonly filters: Filters;
  /** The Market's region codes. */
  readonly states: readonly string[];
  /** The Market's day now. */
  readonly today: string;
  /** False: the filters by a cost are not offered. */
  readonly costsAvailable: boolean;
  readonly onApply: (filters: Filters) => void;
  readonly close: () => void;
}) {
  const t = useTranslations('delivery-costs');
  const ts = useTranslations('sales-lists');
  const to = useTranslations('orders');
  const fleets = FLEETS.map((value) => ({ value, label: t(`fleet.${value}`) }));
  const options = (field: Exclude<FilterField, 'paid'>): ListFilterField['options'] => {
    switch (field) {
      case 'deliveryMethod':
        return DELIVERY_METHODS.map((value) => ({ value, label: to(`delivery-method.${value}`) }));
      case 'courier':
        return [...fleets, { value: NOT_RECORDED, label: t('not-recorded') }];
      case 'fleet':
        return fleets;
      case 'state': {
        // A link can name a state the Market no longer lists: it stays in the list it is chosen in.
        const now = filters.state;
        const codes =
          now === undefined || now === NOT_RECORDED || states.includes(now)
            ? states
            : [...states, now];
        return [
          ...codes.map((value) => ({ value, label: value })),
          { value: NOT_RECORDED, label: t('not-recorded') },
        ];
      }
      case 'freeDelivery':
        return FREE_DELIVERY.map((value) => ({ value, label: t(`free-reason.${value}`) }));
      case 'costStatus':
        return COST_STATUSES.map((value) => ({ value, label: t(`cost-status.${value}`) }));
    }
  };
  const fields: ListFilterField[] = FILTER_FIELDS.filter(
    (field) => costsAvailable || !COST_FILTERS.includes(field),
  ).map((field) => ({
    id: field,
    label: t(`filter.name.${field}`),
    ...(field === 'paid'
      ? {
          options: [],
          control: (control) => <PaidDaysControl control={control} today={today} />,
        }
      : { options: options(field) }),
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
