'use client';

import { ListFilterPanel, type ListFilterField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { AMOUNT_STEPS } from '../payouts/list/payouts-list-types.ts';
import { DATE_PRESETS } from '../sales/date-presets.ts';
import { formatMinor, parseAmount } from '../wallet/money.ts';
import { REASONS, SCOPES, filtersOf, type Filters } from './held-money-types.ts';

/**
 * The filter builder: Why, Covers, Since (a date preset on the clock of the list's zone) and the
 * lowest and highest amount.
 */
export function HeldMoneyFilterPanel({
  filters,
  currency,
  onApply,
  close,
}: {
  readonly filters: Filters;
  /** The currency of the amount steps; null (nothing read yet) leaves the amount filters out. */
  readonly currency: string | null;
  readonly onApply: (filters: Filters) => void;
  readonly close: () => void;
}) {
  const t = useTranslations('held-money');
  const ts = useTranslations('sales-lists');
  const locale = useLocale();
  const amounts =
    currency === null
      ? []
      : AMOUNT_STEPS.flatMap((step) => {
          const parsed = parseAmount(step, currency);
          return parsed.ok
            ? [{ value: step, label: formatMinor(parsed.minor, currency, locale) }]
            : [];
        });
  const fields: ListFilterField[] = [
    {
      id: 'reason',
      label: t('filter.name.reason'),
      options: REASONS.map((value) => ({ value, label: t(`why.${value}`) })),
    },
    {
      id: 'scope',
      label: t('filter.name.scope'),
      options: SCOPES.map((value) => ({ value, label: t(`scope.${value}`) })),
    },
    {
      id: 'since',
      label: t('filter.name.since'),
      options: DATE_PRESETS.map((value) => ({ value, label: ts(`date-preset.${value}`) })),
    },
    ...(amounts.length === 0
      ? []
      : [
          { id: 'minAmount', label: t('filter.name.minAmount'), options: amounts },
          { id: 'maxAmount', label: t('filter.name.maxAmount'), options: amounts },
        ]),
  ];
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
