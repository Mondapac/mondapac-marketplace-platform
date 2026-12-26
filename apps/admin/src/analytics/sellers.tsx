import { DashboardSlot, GridItem, KpiCard, formatCount, type DashboardSource } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { kpiMoney } from '../dashboard/kpi-format.ts';
import { Skeleton, Slot, useStalled, type CardProps } from '../dashboard/kpi-parts.tsx';
import type { KpiMoney, KpiSectionName } from '../dashboard/kpi-types.ts';
import { KPI_LAYOUT, TopSellers, financeOf, operationsOf } from '../dashboard/kpis.tsx';
import { SellerStates, decidedSellers, type SellerCounts } from '../dashboard/seller-states.tsx';
import { SellerSignUpsCard } from './seller-sign-ups.tsx';
import type { Widget } from '../dashboard/types.ts';

/** What the Sellers page reads of the KPI answer, and nothing else. */
export const SELLERS_SECTIONS = [
  'operations',
  'finance',
  'top-sellers',
  'sellers-at-risk',
  'seller-sign-ups',
] as const satisfies readonly KpiSectionName[];

/** The counts of the sellers list; null without the keys of the sellers and of their access state. */
export type SellerCountsSource = DashboardSource<Widget<SellerCounts> | null>;

function useCommon(id: 'with-orders' | 'gmv-per-seller' | 'approved' | 'at-risk') {
  const t = useTranslations('analytics.sellers');
  const label = t(`${id}.label`);
  return {
    label,
    definition: t(`${id}.definition`),
    definitionLabel: useTranslations('dashboard.kpis')('def.what', { name: label }),
  };
}

/** How many sellers are approved now; null when the read failed or the keys are missing. */
export const approvedOf = (widget: Widget<SellerCounts> | null): number | null =>
  widget?.kind === 'ok' ? (widget.value.stateCounts?.approved ?? null) : null;

/** Sellers with a paid order in the period, beside how many are approved now (its own keys). */
export function SellersWithOrdersCard({
  source,
  allowed,
  sellers,
}: CardProps & { readonly sellers: SellerCountsSource }) {
  const t = useTranslations('analytics.sellers');
  const locale = useLocale();
  const stalled = useStalled();
  const common = useCommon('with-orders');
  const base = { ...common, icon: 'store' as const, tile: 'blue' as const, highlight: true };
  if (!allowed.orders) return null;
  return (
    <Slot
      source={source}
      layout={KPI_LAYOUT}
      fallback={<Skeleton icon="store" label={common.label} />}
    >
      {(result) => {
        const operations = operationsOf(result, allowed);
        if (operations.kind === 'hidden') return null;
        const count = operations.kind === 'ok' ? operations.kpis.sellersWithOrders : null;
        if (count === null)
          return <KpiCard {...base} scope={t('with-orders.scope')} error={stalled} />;
        const card = (approved: number | null) => (
          <KpiCard
            {...base}
            value={formatCount(count, false, locale)}
            scope={
              approved === null
                ? t('with-orders.scope')
                : t('with-orders.scope-approved', { count: approved })
            }
          />
        );
        // The figure never waits for the other read: its line fills in when that answers.
        return (
          <DashboardSlot source={sellers} fallback={card(null)}>
            {(widget) => card(approvedOf(widget))}
          </DashboardSlot>
        );
      }}
    </Slot>
  );
}

/** `total / count` in minor units, rounded half up; null with no seller. */
function perSeller(total: KpiMoney, count: number): KpiMoney | null {
  if (count <= 0) return null;
  const divisor = BigInt(count);
  return {
    amountMinor: String((BigInt(total.amountMinor) * 2n + divisor) / (divisor * 2n)),
    currency: total.currency,
  };
}

/** GMV divided by the sellers with orders: made of two figures, so it needs the keys of both. */
export function GmvPerSellerCard({ source, allowed }: CardProps) {
  const t = useTranslations('analytics.sellers');
  const locale = useLocale();
  const stalled = useStalled();
  const common = useCommon('gmv-per-seller');
  const base = {
    ...common,
    icon: 'wallet' as const,
    tile: 'aqua' as const,
    scope: t('gmv-per-seller.scope'),
  };
  if (!allowed.money || !allowed.orders) return null;
  return (
    <Slot
      source={source}
      layout={KPI_LAYOUT}
      fallback={<Skeleton icon="wallet" label={common.label} />}
    >
      {(result) => {
        const finance = financeOf(result, allowed);
        const operations = operationsOf(result, allowed);
        if (finance.kind === 'hidden' || operations.kind === 'hidden') return null;
        const count = operations.kind === 'ok' ? operations.kpis.sellersWithOrders : null;
        if (finance.kind === 'failed' || count === null) {
          return <KpiCard {...base} error={stalled} />;
        }
        const average = perSeller(finance.kpis.current.gmvWithTax, count);
        if (average === null) return <KpiCard {...base} note={t('gmv-per-seller.none')} />;
        return <KpiCard {...base} value={kpiMoney(average, locale)} />;
      }}
    </Slot>
  );
}

/** The sellers approved now, whatever the period. */
export function ApprovedSellersCard({ sellers }: { readonly sellers: SellerCountsSource }) {
  const t = useTranslations('analytics.sellers');
  const locale = useLocale();
  const stalled = useStalled();
  const common = useCommon('approved');
  const base = {
    ...common,
    icon: 'shield-check' as const,
    tile: 'violet' as const,
    href: '/sellers',
  };
  if (sellers === null) return null;
  return (
    <DashboardSlot
      source={sellers}
      layout={KPI_LAYOUT}
      fallback={<Skeleton icon="shield-check" label={common.label} />}
    >
      {(widget) => {
        if (widget === null) return null;
        if (widget.kind === 'error') {
          return <KpiCard {...base} scope={t('approved.scope-none')} error={stalled} />;
        }
        const approved = approvedOf(widget);
        if (approved === null) return null;
        return (
          <KpiCard
            {...base}
            value={formatCount(approved, false, locale)}
            scope={t('approved.scope', { count: widget.value.counts.all })}
          />
        );
      }}
    </DashboardSlot>
  );
}

/** The sellers whose health needs a look now, whatever the period. */
export function SellersAtRiskCard({ source }: Pick<CardProps, 'source'>) {
  const t = useTranslations('analytics.sellers');
  const locale = useLocale();
  const stalled = useStalled();
  const common = useCommon('at-risk');
  const base = {
    ...common,
    icon: 'alert-triangle' as const,
    tile: 'slate' as const,
    href: '/sellers/needs-a-look',
    scope: t('at-risk.scope'),
  };
  return (
    <Slot
      source={source}
      layout={KPI_LAYOUT}
      fallback={<Skeleton icon="alert-triangle" label={common.label} />}
    >
      {(result) => {
        if (result.kind === 'error') return <KpiCard {...base} error={stalled} />;
        const count = result.value.health?.sellersAtRisk ?? null;
        if (count === null) return null;
        if (count.status === 'error') return <KpiCard {...base} error={stalled} />;
        return <KpiCard {...base} value={formatCount(count.count, false, locale)} />;
      }}
    </Slot>
  );
}

/** The cards of Analytics > Sellers, in order. Each shows only with its own keys. */
export function SellersCards({
  sellers,
  canOpenSellers,
  ...cards
}: CardProps & {
  readonly sellers: SellerCountsSource;
  /** The key of the sellers pages, which also opens Sellers at risk. */
  readonly canOpenSellers: boolean;
}) {
  const t = useTranslations('analytics.sellers');
  return (
    <>
      <SellersWithOrdersCard {...cards} sellers={sellers} />
      <GmvPerSellerCard {...cards} />
      <ApprovedSellersCard sellers={sellers} />
      {canOpenSellers ? <SellersAtRiskCard source={cards.source} /> : null}
      {cards.allowed.sellerSignUps ? (
        <GridItem span={12}>
          <SellerSignUpsCard {...cards} />
        </GridItem>
      ) : null}
      {cards.allowed.money ? <TopSellers {...cards} canOpenSellers={canOpenSellers} /> : null}
      {sellers === null ? null : (
        <GridItem span={12}>
          <SellerStates
            source={sellers}
            scopeOf={(counts) =>
              counts === null
                ? t('states.scope-none')
                : t('states.scope', { count: decidedSellers(counts) ?? 0 })
            }
            failedInPlace
          />
        </GridItem>
      )}
    </>
  );
}
