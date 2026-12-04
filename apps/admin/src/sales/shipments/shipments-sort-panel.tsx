'use client';

import { ListSortPanel } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import {
  defaultDirection,
  sortsOf,
  type Direction,
  type Scope,
  type Sort,
} from './shipments-types.ts';

/**
 * The sort menu (page numbers only): one field and the direction, applied as they are chosen.
 * Times read "Newest first / Oldest first"; the total reads "Highest first / Lowest first"; the
 * acceptance deadline reads "Latest first / Soonest first".
 */
export function ShipmentsSortPanel({
  scope = 'courier',
  sort,
  direction,
  onChange,
}: {
  readonly scope?: Scope;
  readonly sort: Sort;
  readonly direction: Direction;
  readonly onChange: (sort: Sort, direction: Direction) => void;
}) {
  const t = useTranslations('shipments.sort');
  return (
    <ListSortPanel
      sort={sort}
      direction={direction}
      fields={sortsOf(scope).map((value) => ({ id: value, label: t(`field.${value}`) }))}
      defaultDirection={() => defaultDirection()}
      orderLabels={(value) => {
        const kind = value === 'total' ? 'amount' : value === 'accept-by' ? 'deadline' : 'date';
        return [t(`${kind}.first`), t(`${kind}.second`)];
      }}
      labels={{ by: t('by'), order: t('order') }}
      name="shipments-sort"
      onChange={(value, next) => onChange(value as Sort, next)}
    />
  );
}
