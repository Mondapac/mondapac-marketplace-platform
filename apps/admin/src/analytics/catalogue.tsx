import { Badge, GridItem, KpiCard, formatCount, type IconName, type KpiTile } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { kpiRate } from '../dashboard/kpi-format.ts';
import {
  Skeleton,
  Slot,
  useStalled,
  type CardProps,
  type Source,
} from '../dashboard/kpi-parts.tsx';
import { ZeroResultSearchesCard } from '../dashboard/kpi-phase2.tsx';
import type { KpiSectionName, MarketHealth } from '../dashboard/kpi-types.ts';
import { KPI_LAYOUT } from '../dashboard/kpis.tsx';

/** What the Catalogue page reads of the KPI answer, and nothing else. */
export const CATALOGUE_SECTIONS = [
  'listings',
  'certificates-expiring',
  'uncertified-listings',
  'zero-result-searches',
] as const satisfies readonly KpiSectionName[];

/** The key of the certificates that end soon; the API checks it again. */
export const CERTIFICATES_PERMISSION = 'certification.seller-certificate.view';

type CountId = 'active' | 'out-of-stock' | 'expiring' | 'lapsed';

const LOOK: Readonly<Record<CountId, { readonly icon: IconName; readonly tile: KpiTile }>> = {
  active: { icon: 'package', tile: 'blue' },
  'out-of-stock': { icon: 'alert-circle', tile: 'violet' },
  expiring: { icon: 'shield-check', tile: 'aqua' },
  lapsed: { icon: 'alert-triangle', tile: 'slate' },
};

/** One count of the answer: left out (null), failed (no count), or the count and what it covers. */
type Reading = { readonly count?: number | undefined; readonly scope?: string } | null;

/**
 * One count of the catalogue as it is now. It does not follow the period, so the card says "Now"
 * and has no change; a count that failed is an error on its own card, never a zero.
 */
function CountCard({
  id,
  source,
  allowed,
  read,
}: {
  readonly id: CountId;
  readonly source: Source;
  readonly allowed: boolean;
  readonly read: (health: MarketHealth) => Reading;
}) {
  const t = useTranslations('analytics.catalogue');
  const dashboard = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const stalled = useStalled();
  const label = t(`${id}.label`);
  const base = {
    ...LOOK[id],
    label,
    definition: t(`${id}.definition`),
    definitionLabel: dashboard('def.what', { name: label }),
    highlight: id === 'active',
  };
  // A card that is never coming holds no place while the page loads.
  if (!allowed) return null;
  return (
    <Slot
      source={source}
      layout={KPI_LAYOUT}
      fallback={<Skeleton icon={LOOK[id].icon} label={label} />}
    >
      {(result) => {
        const failed = <KpiCard {...base} scope={t('now')} error={stalled} />;
        if (result.kind === 'error') return failed;
        const { health } = result.value;
        const reading = health === null ? null : read(health);
        if (reading === null) return null;
        if (reading.count === undefined) return failed;
        return (
          <KpiCard
            {...base}
            value={formatCount(reading.count, false, locale)}
            scope={reading.scope ?? t(`${id}.scope` as 'active.scope')}
            {...(id === 'lapsed'
              ? {
                  // The same words as the dashboard: any lapsed certificate is an incident.
                  badge: (
                    <Badge tone={reading.count > 0 ? 'critical' : 'success'}>
                      {dashboard(reading.count > 0 ? 'health.incident' : 'health.clear')}
                    </Badge>
                  ),
                }
              : {})}
          />
        );
      }}
    </Slot>
  );
}

/**
 * The cards of Analytics > Catalogue, in order: four counts of this moment, then what shoppers
 * searched and did not find in the period. Each shows only with its own key.
 */
export function CatalogueCards({
  mayCertificates,
  ...cards
}: CardProps & {
  /** The session holds {@link CERTIFICATES_PERMISSION}. */
  readonly mayCertificates: boolean;
}) {
  const t = useTranslations('analytics.catalogue');
  const locale = useLocale();
  const { source, allowed } = cards;
  // The products key: the listings and the searches are one team's view.
  const products = allowed.searches;
  return (
    <>
      <CountCard
        id="active"
        source={source}
        allowed={products}
        read={({ listings }) =>
          listings && { count: listings.status === 'ok' ? listings.active : undefined }
        }
      />
      <CountCard
        id="out-of-stock"
        source={source}
        allowed={products}
        read={({ listings }) =>
          listings && {
            count: listings.status === 'ok' ? listings.outOfStock : undefined,
            // No share with no listing: there is nothing to divide by.
            scope:
              listings.outOfStockRateBp == null
                ? t('out-of-stock.scope-none')
                : t('out-of-stock.scope', { rate: kpiRate(listings.outOfStockRateBp, locale) }),
          }
        }
      />
      <CountCard
        id="expiring"
        source={source}
        allowed={mayCertificates}
        read={({ certificatesExpiring: expiring }) =>
          expiring && {
            count: expiring.status === 'ok' ? expiring.count : undefined,
            scope: t('expiring.scope', { days: expiring.withinDays ?? 30 }),
          }
        }
      />
      <CountCard
        id="lapsed"
        source={source}
        allowed={products}
        read={({ uncertifiedListings: lapsed }) =>
          lapsed && { count: lapsed.status === 'ok' ? lapsed.count : undefined }
        }
      />
      <GridItem span={12}>
        <ZeroResultSearchesCard {...cards} />
      </GridItem>
    </>
  );
}
