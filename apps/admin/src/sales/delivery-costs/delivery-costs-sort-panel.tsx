'use client';

import { ListSortPanel } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import {
  COST_SORTS,
  SORTS,
  defaultDirection,
  type Direction,
  type Sort,
} from './delivery-costs-types.ts';

/** The sort menu (page numbers only): one field and the direction, applied as they are chosen. */
export function DeliveryCostsSortPanel({
  sort,
  direction,
  onChange,
  costsAvailable,
}: {
  /** False: the fleet price and margin are hidden, so they are not offered as sorts either. */
  readonly costsAvailable: boolean;
  readonly sort: Sort;
  readonly direction: Direction;
  readonly onChange: (sort: Sort, direction: Direction) => void;
}) {
  const t = useTranslations('delivery-costs.sort');
  return (
    <ListSortPanel
      sort={sort}
      direction={direction}
      fields={SORTS.filter((value) => costsAvailable || !COST_SORTS.includes(value)).map(
        (value) => ({ id: value, label: t(`field.${value}`) }),
      )}
      defaultDirection={() => defaultDirection()}
      orderLabels={(value) => {
        const kind = value === 'paid' ? 'date' : 'amount';
        return [t(`${kind}.first`), t(`${kind}.second`)];
      }}
      labels={{ by: t('by'), order: t('order') }}
      name="delivery-costs-sort"
      onChange={(value, next) => onChange(value as Sort, next)}
    />
  );
}
