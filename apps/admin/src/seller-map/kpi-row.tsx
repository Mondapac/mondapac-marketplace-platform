'use client';

import { KpiCard, type IconName, type KpiTile } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { KpiSelection } from '../dashboard/kpi-range.ts';
import { numberFormat } from '../shared/intl.ts';
import { sellersHref, type MapPlace } from './place.ts';
import type { MapStatus } from '../sellers/seller-map-filters.ts';
import type { MapTotals } from './types.ts';

/** The four figures of the level; the three of sellers open the Sellers list with those sellers. */
export function KpiRow({
  totals,
  place,
  activityId,
  period,
}: {
  readonly totals: MapTotals;
  readonly place: MapPlace;
  readonly activityId: string | null;
  readonly period: KpiSelection;
}) {
  const t = useTranslations('analytics.seller-map');
  const locale = useLocale();
  const { counts } = totals.total;
  const number = (value: number) => numberFormat(locale, {}).format(value);
  const card = (
    status: Exclude<MapStatus, 'any'>,
    count: number,
    icon: IconName,
    tile: KpiTile,
    scope: string,
    definition: string,
  ) => (
    <KpiCard
      key={status}
      icon={icon}
      tile={tile}
      label={t(`status.${status}`)}
      definition={definition}
      definitionLabel={t('kpi.what', { name: t(`status.${status}`) })}
      value={number(count)}
      scope={scope}
      {...(count === 0 ? {} : { href: sellersHref({ status }, place, activityId, period) })}
    />
  );
  const { postcodeLabel } = totals.settings;
  const postcodes = t('kpi.postcodes', { label: postcodeLabel });
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
      {counts.selling === null || counts.notSelling === null ? (
        <>
          {card('approved', counts.approved, 'store', 'blue', t('now'), t('kpi.approved-means'))}
          {card('waiting', counts.waiting, 'clock', 'violet', t('now'), t('kpi.waiting-means'))}
          {card('suspended', counts.suspended, 'ban', 'slate', t('now'), t('kpi.suspended-means'))}
        </>
      ) : (
        <>
          {card(
            'selling',
            counts.selling,
            'store',
            'blue',
            t('kpi.approved-of', { approved: counts.approved }),
            t('kpi.selling-means'),
          )}
          {card(
            'not-selling',
            counts.notSelling,
            'alert-circle',
            'slate',
            t('kpi.not-selling'),
            t('kpi.not-selling-means'),
          )}
          {card('waiting', counts.waiting, 'clock', 'violet', t('now'), t('kpi.waiting-means'))}
        </>
      )}
      <KpiCard
        icon="map-pin"
        tile="aqua"
        label={postcodes}
        definition={t('kpi.postcodes-means')}
        definitionLabel={t('kpi.what', { name: postcodes })}
        value={number(totals.postcodesWithSeller)}
        scope={t('kpi.postcodes-of', {
          total: number(totals.postcodesInScope),
          place: totals.scope.name,
        })}
      />
    </div>
  );
}
