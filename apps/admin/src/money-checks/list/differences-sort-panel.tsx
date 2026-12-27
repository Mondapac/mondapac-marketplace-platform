'use client';

import { ListSortPanel } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { SORTS, DEFAULT_DIRECTION, type Direction, type Sort } from './differences-list-types.ts';

/** The sort menu: one field and the direction, applied as they are chosen. */
export function DifferencesSortPanel({
  sort,
  direction,
  onChange,
}: {
  readonly sort: Sort;
  readonly direction: Direction;
  readonly onChange: (sort: Sort, direction: Direction) => void;
}) {
  const t = useTranslations('money-checks.list.sort');
  return (
    <ListSortPanel
      sort={sort}
      direction={direction}
      fields={SORTS.map((value) => ({ id: value, label: t(`field.${value}`) }))}
      defaultDirection={() => DEFAULT_DIRECTION}
      orderLabels={(value) => [t(`${value as Sort}.first`), t(`${value as Sort}.second`)]}
      labels={{ by: t('by'), order: t('order') }}
      name="money-differences-sort"
      onChange={(value, next) => onChange(value as Sort, next)}
    />
  );
}
