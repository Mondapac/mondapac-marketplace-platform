'use client';

import { ShareBar, formatCount } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';

/**
 * Coupons that were used against those that ended without one use, with the table toggle. A client
 * component, because a server component cannot pass the chart its formatter.
 */
export function CouponsBar({ used, ended }: { readonly used: number; readonly ended: number }) {
  const t = useTranslations('analytics.marketing.coupons.bar');
  const locale = useLocale();
  return (
    <ShareBar
      title={t('title')}
      items={[
        { id: 'used', label: t('used'), value: used, colorKey: 'cat-2' },
        { id: 'ended', label: t('ended'), value: ended, colorKey: 'cat-1' },
      ]}
      formatValue={(value) => formatCount(value, false, locale)}
      otherLabel={t('other')}
      emptyLabels={{ empty: t('none') }}
      labels={{
        viewAsTable: t('table'),
        viewAsChart: t('chart'),
        categoryColumn: t('col.kind'),
        valueColumn: t('col.count'),
        shareColumn: t('col.share'),
      }}
    />
  );
}
