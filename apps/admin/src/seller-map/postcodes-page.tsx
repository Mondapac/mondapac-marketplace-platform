'use client';

import { EmptyState, LinkButton, LoadError, PageHeader } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { PERIOD_KEY } from '../dashboard/kpi-format.ts';
import { validateRange, type KpiSelection } from '../dashboard/kpi-range.ts';
import { KPI_PERIODS } from '../dashboard/kpi-types.ts';
import { PeriodSwitch } from '../dashboard/period-switch.tsx';
import type { ListPagingMode } from '../shared/paged-list/types.ts';
import { mapHref, postcodesHref, type MapPlace } from './place.ts';
import {
  PostcodesList,
  type PostcodesMarket,
  type PostcodesKeys,
  type PostcodesTab,
} from './postcodes-list.tsx';

/**
 * Analytics > Seller map > Postcodes: "Show all" of the Sales and Coverage views. The address holds
 * the service area, the period and the activity, never a postcode.
 */
export function PostcodesPage({
  title,
  place,
  activityId,
  tab,
  keys,
  market,
  selection,
  today,
  zone,
  csrfToken,
  accountId,
  marketId,
  paging,
}: {
  readonly title: string;
  readonly place: MapPlace | null;
  readonly activityId: string | null;
  readonly tab: PostcodesTab;
  readonly keys: PostcodesKeys;
  /** Null: it could not be read. */
  readonly market: PostcodesMarket | null;
  readonly selection: KpiSelection;
  readonly today: string;
  readonly zone: string;
  readonly csrfToken: string;
  readonly accountId: string;
  readonly marketId: string;
  readonly paging: ListPagingMode;
}) {
  const t = useTranslations('analytics.seller-map-postcodes');
  const tp = useTranslations('dashboard.kpis.period');
  const tr = useTranslations('dashboard.kpis.range');
  const back = (
    <LinkButton
      variant="secondary"
      href={mapHref(
        place,
        activityId,
        selection,
        tab === 'sales' ? 'sales' : tab === 'far' ? 'coverage' : 'activity',
      )}
    >
      {t('back')}
    </LinkButton>
  );
  if (!keys.postcodes || place?.area == null) {
    return (
      <>
        <PageHeader title={title} className="mb-4" />
        <EmptyState
          icon="map-pin"
          title={t(keys.postcodes ? 'no-area' : 'no-access')}
          action={back}
        />
      </>
    );
  }
  const refusals =
    selection.id === 'custom'
      ? validateRange({ from: selection.from, to: selection.to, today })
      : [];
  const list =
    market === null ? (
      <LoadError message={t('error.unavailable')} retryLabel={t('retry')} />
    ) : refusals.length > 0 ? (
      <p className="text-sm text-fg-secondary">{tr('choose')}</p>
    ) : (
      <PostcodesList
        place={place}
        activityId={activityId}
        tab={tab}
        keys={keys}
        market={market}
        period={selection}
        csrfToken={csrfToken}
        accountId={accountId}
        marketId={marketId}
        paging={paging}
      />
    );
  // Without the sales there is nothing a period would change.
  if (!keys.money) {
    return (
      <>
        <PageHeader title={title} className="mb-4" actionsSlot={false} actions={back} />
        {list}
      </>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PeriodSwitch
        title={title}
        label={tp('label')}
        options={[...KPI_PERIODS, 'custom' as const].map((id) => ({
          id,
          label: tp(PERIOD_KEY[id] as 'today'),
        }))}
        selection={selection}
        today={today}
        zone={zone}
        fields={refusals}
        canExport={false}
        exportMenu={back}
        hrefOf={(next) => postcodesHref(tab, place, activityId, next)}
      >
        {list}
      </PeriodSwitch>
    </div>
  );
}
