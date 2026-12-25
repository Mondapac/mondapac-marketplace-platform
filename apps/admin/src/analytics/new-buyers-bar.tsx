'use client';

import { ShareBar, formatCount } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';

/**
 * The paid seller orders of known buyers, first against repeat, with the table toggle. A client
 * component, because a server component cannot pass the chart its formatter.
 */
export function BuyerOrdersBar({
  first,
  repeat,
}: {
  readonly first: number;
  readonly repeat: number;
}) {
  const t = useTranslations('analytics.marketing.new-buyers.orders');
  const locale = useLocale();
  return (
    <ShareBar
      title={t('title')}
      items={[
        { id: 'repeat', label: t('repeat'), value: repeat, colorKey: 'cat-1' },
        { id: 'first', label: t('first'), value: first, colorKey: 'cat-2' },
      ]}
      formatValue={(value) => formatCount(value, false, locale)}
      otherLabel={t('other')}
      emptyLabels={{ empty: t('none') }}
      labels={{
        viewAsTable: t('table'),
        viewAsChart: t('chart'),
        categoryColumn: t('col.kind'),
        valueColumn: t('col.orders'),
        shareColumn: t('col.share'),
      }}
    />
  );
}
