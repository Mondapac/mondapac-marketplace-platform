'use client';

import { useLocale, useTranslations } from 'next-intl';
import { listText } from '../shared/intl.ts';
import { useServiceAreas } from '../shared/picker/service-area-picker-field.tsx';
import { useSiteCategories } from '../shared/picker/site-category-picker-field.tsx';
import type { GroupRule } from './group-rule.ts';

/** The conditions of a group in words, one line each. Areas and categories show by name. */
export function GroupRuleSummary({
  rule,
  canReadAreas,
}: {
  readonly rule: GroupRule;
  readonly canReadAreas: boolean;
}) {
  const t = useTranslations('customers.groups.rule.summary');
  const locale = useLocale();
  const areas = useServiceAreas(canReadAreas && rule.areas !== null);
  const categories = useSiteCategories();
  const names = (
    kind: 'areas' | 'categories',
    loading: boolean,
    ids: readonly string[],
    nameOf: (id: string) => string | null,
  ): string => {
    if (loading) return '…';
    const known = ids.map(nameOf).filter((name) => name !== null);
    const list = listText(known, locale);
    const more = ids.length - known.length;
    return known.length === 0
      ? t(`unnamed.${kind}`, { count: more })
      : more === 0
        ? list
        : t('and-unnamed', { list, count: more });
  };
  const { orders, recentOrders, lastOrder } = rule;
  const lines: string[] = [];
  if (orders !== null) {
    const { min, max } = orders;
    if (max === 0) lines.push(t('orders-none'));
    else if (min !== null && min === max) lines.push(t('orders-exactly', { count: min }));
    else if (min !== null && max !== null) lines.push(t('orders-between', { min, max }));
    else if (min !== null) lines.push(t('orders-min', { count: min }));
    else lines.push(t('orders-max', { count: max ?? 0 }));
  }
  if (recentOrders !== null) {
    lines.push(t('recent', { count: recentOrders.min, days: recentOrders.days }));
  }
  if (lastOrder !== null) {
    if (lastOrder.olderThanDays !== null) lines.push(t('older', { days: lastOrder.olderThanDays }));
    if (lastOrder.withinDays !== null) lines.push(t('within', { days: lastOrder.withinDays }));
  }
  if (rule.areas !== null) {
    lines.push(
      t('areas', {
        names: names(
          'areas',
          canReadAreas && areas.read === 'loading',
          rule.areas.codes,
          areas.areaNameOf,
        ),
        days: rule.areas.days,
      }),
    );
  }
  if (rule.categories !== null) {
    lines.push(
      t('categories', {
        names: names(
          'categories',
          categories.state === 'loading',
          rule.categories.ids,
          (id) => categories.rowOf(id)?.name ?? null,
        ),
        days: rule.categories.days,
      }),
    );
  }
  return (
    <ul className="m-0 flex list-disc flex-col gap-1 ps-5 text-sm text-fg">
      {lines.map((line) => (
        <li key={line} className="wrap-anywhere">
          {line}
        </li>
      ))}
    </ul>
  );
}
