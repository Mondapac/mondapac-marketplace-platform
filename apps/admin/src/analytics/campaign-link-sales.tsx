import { BarList, ChartEmpty, DashboardCard, type BarListItem } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { kpiMoney, kpiRate } from '../dashboard/kpi-format.ts';
import { CardSkeleton, Slot, part, useRange, type CardProps } from '../dashboard/kpi-parts.tsx';
import { Hint, MUTED, failedCard, joined } from '../dashboard/kpi-phase2.tsx';
import type { CampaignLinkSalesKpis, LinkSalesRow } from '../dashboard/kpi-types.ts';
import { CAMPAIGNS_HREF, campaignHref } from '../marketing/types.ts';

type Available = Extract<CampaignLinkSalesKpis, { status: 'available' }>;

function Sales({ k }: { readonly k: Available }) {
  const t = useTranslations('analytics.marketing.link-sales');
  const locale = useLocale();
  const itemOf = ({ source, link, orders, sales }: LinkSalesRow): BarListItem => {
    const detail = joined(
      link?.campaignName ?? null,
      orders === null ? null : t('orders', { count: orders }),
    );
    return {
      id: link?.id ?? source,
      label: link?.label ?? t(`source.${source}`),
      value: sales === null ? null : Number(sales.amountMinor),
      display: sales === null ? t('held-back') : kpiMoney(sales, locale),
      ...(detail === '' ? {} : { detail }),
      ...(link === null ? {} : { href: campaignHref(link.campaignId) }),
    };
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <span className="text-2xl font-semibold tabular-nums text-fg">
          {kpiMoney(k.sales, locale)}
        </span>
        <span className={MUTED}>
          {joined(
            t('orders', { count: k.orders }),
            k.gmvShareBp === null ? null : t('of-gmv', { share: kpiRate(k.gmvShareBp, locale) }),
          )}
        </span>
      </div>
      <BarList label={t('title')} items={k.rows.map(itemOf)} />
      {k.rows.some((row) => row.orders === null) ? (
        <p className={`m-0 ${MUTED}`}>{t('held-back-why')}</p>
      ) : null}
    </div>
  );
}

/** Links that are not counted are said, so that a missing row is never read as no sales. */
function LinksOff({ k }: { readonly k: Exclude<CampaignLinkSalesKpis, { status: 'off' }> }) {
  const t = useTranslations('analytics.marketing.link-sales');
  if (k.countsLinks) return null;
  // Without the rows it is not known whether an older order came from a link.
  const words =
    k.status === 'available'
      ? k.rows.some(({ source }) => source === 'link' || source === 'other-links')
        ? 'links-off-earlier'
        : 'links-off'
      : k.status === 'not-enough-data' && k.none
        ? 'links-off'
        : 'links-off-maybe';
  return <p className={`m-0 ${MUTED}`}>{t(words)}</p>;
}

function Body({ k }: { readonly k: CampaignLinkSalesKpis }) {
  const t = useTranslations('analytics.marketing.link-sales');
  if (k.status === 'off') return <ChartEmpty height={120} message={t('off')} />;
  return (
    <div className="flex flex-col gap-4">
      {k.status === 'available' ? (
        <Sales k={k} />
      ) : k.status === 'too-many-orders' ? (
        <ChartEmpty height={120} message={t('too-many')} hint={t('too-many-hint')} />
      ) : k.none ? (
        <ChartEmpty height={120} message={t(k.countsLinks ? 'none' : 'none-links-off')} />
      ) : (
        <ChartEmpty
          height={120}
          message={t('not-enough')}
          hint={t(k.countsLinks ? 'not-enough-hint' : 'not-enough-hint-links-off', {
            minimum: k.minimum,
          })}
        />
      )}
      <LinksOff k={k} />
    </div>
  );
}

/**
 * The orders of the period that a campaign link, a partner's code or a friend's invite brought, each
 * in one row (marketing plan PR 4.5). Rows of links open their campaign.
 */
export function CampaignLinkSalesCard({ source, allowed }: Pick<CardProps, 'source' | 'allowed'>) {
  const t = useTranslations('analytics.marketing.link-sales');
  const range = useRange();
  const frame = { id: 'analytics-link-sales', title: t('title') };
  return (
    <Slot source={source} fallback={<CardSkeleton {...frame} height={220} />}>
      {(result) => {
        const sales = part(result, allowed.campaignLinks, (value) => value.campaignLinkSales);
        if (sales.kind === 'hidden') return null;
        if (sales.kind === 'failed') return failedCard(frame);
        const scope = range(sales.value);
        return (
          <DashboardCard
            {...frame}
            {...(scope === null ? {} : { scope })}
            action={{ href: CAMPAIGNS_HREF, label: t('action') }}
            titleAdornment={<Hint name={frame.title} definition={t('definition')} />}
          >
            <Body k={sales.kpis} />
          </DashboardCard>
        );
      }}
    </Slot>
  );
}
