'use client';

import { Button, DashboardCard, formatCount } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type ComponentProps } from 'react';
import { longDays } from '../../dashboard/kpi-format.ts';
import { FIGURE, MUTED, Tile } from '../../dashboard/kpi-phase2.tsx';
import { SellersTaxList } from './sellers-list.tsx';
import { HistoryNote, useAmount } from './own-tax-card.tsx';
import type { TaxReport } from './types.ts';

/** What the sellers owe, each for itself: the totals, then the list for whoever may see names. */
export function SellersTaxCard({
  report: { sellers, currency, period },
  list,
}: {
  readonly report: TaxReport;
  /** The sellers one by one; null without the key of names. */
  readonly list: Omit<ComponentProps<typeof SellersTaxList>, 'missingOnly'> | null;
}) {
  const t = useTranslations('analytics.tax.sellers');
  const locale = useLocale();
  const amount = useAmount(currency);
  const { totals, history } = sellers;
  // How often the sellers without a saved tax were asked for: each time the list starts anew on them.
  const [asked, setAsked] = useState(0);
  return (
    <DashboardCard
      id="tax-sellers"
      title={t('title')}
      scope={t('scope', { days: longDays(period, locale) })}
    >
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
              <Tile
                label={t('without-tax')}
                hint={
                  <>
                    {t('of-documents', { count: totals.documents })}
                    {list === null || totals.withoutTax === 0 ? null : (
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        onClick={() => setAsked((times) => times + 1)}
                      >
                        {t('show-missing')}
                      </Button>
                    )}
                  </>
                }
              >
                <span className={FIGURE}>{formatCount(totals.withoutTax, false, locale)}</span>
              </Tile>
            </div>
            {list === null ? (
              <p className={`m-0 ${MUTED}`}>{t('names-hidden')}</p>
            ) : (
              <SellersTaxList key={asked} {...list} missingOnly={asked > 0} />
            )}
            <p className={`m-0 ${MUTED}`}>{t('note')}</p>
          </>
        )}
      </div>
    </DashboardCard>
  );
}
