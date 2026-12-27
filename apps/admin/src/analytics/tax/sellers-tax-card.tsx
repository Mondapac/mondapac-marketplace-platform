import { DashboardCard, formatCount } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { FIGURE, MUTED, Tile } from '../../dashboard/kpi-phase2.tsx';
import { HistoryNote, useAmount } from './own-tax-card.tsx';
import type { TaxReport } from './types.ts';

/** What the sellers owe, each for itself: the totals, then the list for whoever may see names. */
export function SellersTaxCard({
  report: { sellers, currency },
  list,
}: {
  readonly report: TaxReport;
  /** The sellers one by one; null without the key of names. */
  readonly list: ReactNode;
}) {
  const t = useTranslations('analytics.tax.sellers');
  const locale = useLocale();
  const amount = useAmount(currency);
  const { totals, history } = sellers;
  return (
    <DashboardCard id="tax-sellers" title={t('title')} scope={t('scope')}>
      <div className="flex min-w-0 flex-col gap-4">
        {history !== 'complete' ? (
          <HistoryNote history={history} />
        ) : totals === null ? null : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {(
                [
                  [t('on-sales'), totals.tax],
                  [t('refunded'), totals.refundedTax],
                  [t('net'), totals.netTax],
                ] as const
              ).map(([label, value]) => (
                <Tile
                  key={label}
                  label={label}
                  hint={totals.known === 'partial' ? t('so-far') : undefined}
                >
                  {totals.known === 'unknown' ? (
                    <span className="text-lg font-medium text-fg-secondary">{t('unknown')}</span>
                  ) : (
                    <span className={FIGURE}>{amount(value)}</span>
                  )}
                </Tile>
              ))}
              <Tile label={t('without-tax')} hint={t('of-documents', { count: totals.documents })}>
                <span className={FIGURE}>{formatCount(totals.withoutTax, false, locale)}</span>
              </Tile>
            </div>
            {list ?? <p className={`m-0 ${MUTED}`}>{t('names-hidden')}</p>}
            <p className={`m-0 ${MUTED}`}>{t('note')}</p>
          </>
        )}
      </div>
    </DashboardCard>
  );
}
