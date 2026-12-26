import {
  DashboardCard,
  DashboardSlot,
  DistributionBar,
  DistributionCardSkeleton,
  type DashboardSource,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { SellerListPage } from '../sellers/types.ts';
import type { Widget } from './types.ts';

/** The counts of the sellers list, without its rows. */
export type SellerCounts = Pick<SellerListPage, 'counts' | 'stateCounts'>;

/**
 * The sellers with a decision, by its state; null when the admin may not see identity's state. A
 * seller asked for changes has no decision yet: `changesNeeded` is here only from an older API, which
 * counts rejected sellers in it.
 */
export const decidedSellers = ({ stateCounts }: SellerCounts): number | null =>
  stateCounts === null
    ? null
    : stateCounts.approved +
      (stateCounts.changesNeeded ?? 0) +
      stateCounts.notApproved +
      stateCounts.suspended;

/** Sellers by access state: one stacked bar, shown only to an admin who may see identity's state. */
export function SellerStates({
  source,
  scopeOf,
  failedInPlace = false,
}: {
  readonly source: DashboardSource<Widget<SellerCounts> | null>;
  /**
   * The line under the title, null while the counts are not known (loading, or failed); the
   * dashboard's own words by default.
   */
  readonly scopeOf?: (counts: SellerCounts | null) => string;
  /** Say in place that the read failed; left out, the card is absent then. */
  readonly failedInPlace?: boolean;
}) {
  const t = useTranslations('dashboard');
  const ts = useTranslations('sellers.list.tab');
  const slowLabel = useTranslations('route')('slow');
  if (source === null) return null;
  const frame = {
    id: 'dash-states',
    title: t('states.title'),
    scope: scopeOf?.(null) ?? t('states.scope'),
    action: { href: '/sellers', label: t('view-all') },
  };
  const parts = [
    { id: 'approved', label: ts('approved'), tone: 'success' },
    { id: 'changes-needed', label: ts('changes-needed'), tone: 'attention' },
    { id: 'not-approved', label: ts('not-approved'), tone: 'neutral' },
    { id: 'suspended', label: ts('suspended'), tone: 'critical' },
  ] as const;
  return (
    <DashboardSlot
      source={source}
      fallback={
        <DistributionCardSkeleton
          {...frame}
          slowLabel={slowLabel}
          stalledLabel={t('error.card')}
          parts={parts}
        />
      }
    >
      {(widget) => {
        if (widget === null) return null;
        if (widget.kind === 'error') {
          return failedInPlace ? <DashboardCard {...frame} error={t('error.card')} /> : null;
        }
        const counts = widget.value.stateCounts;
        if (counts === null) return null;
        const value = {
          approved: counts.approved,
          'changes-needed': counts.changesNeeded ?? 0,
          'not-approved': counts.notApproved,
          suspended: counts.suspended,
        };
        return (
          <DashboardCard {...frame} scope={scopeOf?.(widget.value) ?? frame.scope}>
            <DistributionBar
              emptyLabel={t('states.empty')}
              parts={parts
                .filter(
                  (part) => part.id !== 'changes-needed' || counts.changesNeeded !== undefined,
                )
                .map((part) => ({ ...part, value: value[part.id] }))}
            />
          </DashboardCard>
        );
      }}
    </DashboardSlot>
  );
}
