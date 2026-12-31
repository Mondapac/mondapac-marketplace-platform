'use client';

import {
  ListColumnsPanel,
  ListFilterPanel,
  ListSortPanel,
  type ListFilterField,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { DATE_PRESETS } from '../../sales/date-presets.ts';
import {
  DEFAULT_COLUMNS,
  FIXED_COLUMNS,
  OPTIONAL_COLUMNS,
  cleanColumns,
  type OptionalColumn,
} from './activity-columns.ts';
import {
  AREAS,
  AUDIT_LOG_AREAS,
  SORTS,
  defaultDirection,
  filtersOf,
  type Direction,
  type Filters,
  type Sort,
} from './activity-types.ts';

const NS = 'sellers.activity';

/** The filter builder: Area and When (a date preset on the clock of the list's zone). */
export function ActivityFilterPanel({
  filters,
  auditLog,
  onApply,
  close,
}: {
  readonly filters: Filters;
  /** The admin may see the Audit log: its areas are offered too. */
  readonly auditLog: boolean;
  readonly onApply: (filters: Filters) => void;
  readonly close: () => void;
}) {
  const t = useTranslations(NS);
  const ts = useTranslations('sales-lists');
  const fields: ListFilterField[] = [
    {
      id: 'area',
      label: t('filter.name.area'),
      options: AREAS.filter(
        (value) => auditLog || value === filters.area || !AUDIT_LOG_AREAS.includes(value),
      ).map((value) => ({ value, label: t(`area.${value}`) })),
    },
    {
      id: 'when',
      label: t('filter.name.when'),
      options: DATE_PRESETS.map((value) => ({ value, label: ts(`date-preset.${value}`) })),
    },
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

/** The sort menu: When or Action, and the direction, applied as they are chosen. */
export function ActivitySortPanel({
  sort,
  direction,
  onChange,
}: {
  readonly sort: Sort;
  readonly direction: Direction;
  readonly onChange: (sort: Sort, direction: Direction) => void;
}) {
  const t = useTranslations(`${NS}.sort`);
  return (
    <ListSortPanel
      sort={sort}
      direction={direction}
      fields={SORTS.map((value) => ({ id: value, label: t(`field.${value}`) }))}
      defaultDirection={(value) => defaultDirection(value as Sort)}
      orderLabels={(value) => [t(`${value as Sort}.first`), t(`${value as Sort}.second`)]}
      labels={{ by: t('by'), order: t('order') }}
      name="seller-activity-sort"
      onChange={(value, next) => onChange(value as Sort, next)}
    />
  );
}

/** The column picker: When, Who, Action and Fields changed are always shown. */
export function ActivityColumnsPanel({
  columns,
  onSave,
  close,
}: {
  readonly columns: readonly OptionalColumn[];
  readonly onSave: (columns: readonly OptionalColumn[]) => void;
  readonly close: () => void;
}) {
  const t = useTranslations(NS);
  const ts = useTranslations('sales-lists.columns');
  return (
    <ListColumnsPanel
      columns={columns}
      optional={OPTIONAL_COLUMNS}
      defaults={DEFAULT_COLUMNS}
      fixed={FIXED_COLUMNS.map((id) => ({ id, label: t(`col.${id}`) }))}
      optionalLabel={(column) => t(`col.${column as OptionalColumn}`)}
      labels={{
        title: ts('title'),
        help: ts('help'),
        always: ts('always'),
        up: (column) => ts('up', { column }),
        down: (column) => ts('down', { column }),
        reset: ts('reset'),
        save: ts('save'),
      }}
      onSave={(next) => onSave(cleanColumns(next))}
      close={close}
    />
  );
}
