import { Banner } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { Slot, part, type Source } from '../dashboard/kpi-parts.tsx';
import type { KpiSelection } from '../dashboard/kpi-range.ts';
import { costsToCheckHref } from '../sales/delivery-costs/report/report-href.ts';

/**
 * "Higher courier costs to check", one line above the delivery cost report: the open deliveries whose
 * replacement courier costs more than the cap, as they stand now, whatever period the report shows
 * (`reporting.delivery-report.view` with `ordering.order.view`). The link opens those deliveries and
 * keeps the report's period for the way back. It fails alone: the report under it stays.
 */
export function CostsToCheckNote({
  source,
  selection,
}: {
  readonly source: Source;
  /** The report's period or range. */
  readonly selection: KpiSelection;
}) {
  const t = useTranslations('analytics.costs-to-check');
  const link = (
    <a className="font-medium text-link underline" href={costsToCheckHref(selection)}>
      {t('view')}
    </a>
  );
  const quiet = 'm-0 text-sm text-fg-muted';
  return (
    <Slot source={source} fallback={<p className={quiet}>{t('loading')}</p>}>
      {(result) => {
        const costs = part(result, true, (value) => value.deliveryCosts);
        // No answer for this session: the line is absent, never a zero.
        if (costs.kind === 'hidden') return null;
        const count =
          costs.kind === 'failed' ? { status: 'error' as const } : costs.kpis.costsToCheck;
        if (count === null) return null;
        if (count.status === 'error') {
          return (
            <p className={quiet}>
              {t('failed')} {link}
            </p>
          );
        }
        if (count.count === 0) return <p className={quiet}>{t('none')}</p>;
        return (
          <Banner tone="attention">
            <p className="m-0">
              {t('count', { count: count.count })} {link}
            </p>
          </Banner>
        );
      }}
    </Slot>
  );
}
