import { ChartCardSkeleton, DashboardGrid, GridItem, PageHeader } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { RetryError } from '../../dashboard/retry-error.tsx';
import type { ListPagingMode } from '../../shared/paged-list/types.ts';
import { OwnTaxCard } from './own-tax-card.tsx';
import { SellersTaxCard } from './sellers-tax-card.tsx';
import { SellersTaxList } from './sellers-list.tsx';
import { TaxFrame } from './tax-frame.tsx';
import type { TaxReportResult, TaxSelection } from './types.ts';

/** The page while the report is read: its two cards, under their real titles. */
export function TaxSkeleton({ title }: { readonly title: string }) {
  const t = useTranslations();
  const labels = { slowLabel: t('route.slow'), stalledLabel: t('dashboard.error.card') };
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader title={title} />
      <DashboardGrid>
        {(['own', 'sellers'] as const).map((part) => (
          <GridItem key={part}>
            <ChartCardSkeleton
              id={`tax-${part}`}
              title={t(`analytics.tax.${part}.title`)}
              height={280}
              {...labels}
            />
          </GridItem>
        ))}
      </DashboardGrid>
    </div>
  );
}

/** Analytics > Tax: two reports on the same days, owed by different parties and never added together. */
export function TaxView({
  title,
  asked,
  result,
  today,
  zone,
  keys,
  csrfToken,
  accountId,
  marketId,
  paging,
}: {
  readonly title: string;
  /** What the address asks for; null: the period of the Tax settings. */
  readonly asked: TaxSelection | null;
  readonly result: TaxReportResult;
  readonly today: string;
  readonly zone: string;
  readonly keys: {
    readonly sellers: boolean;
    readonly export: boolean;
    readonly settings: boolean;
  };
  readonly csrfToken: string;
  readonly accountId: string;
  readonly marketId: string;
  readonly paging: ListPagingMode;
}) {
  const t = useTranslations('analytics');
  const report = result.kind === 'ok' ? result.value : null;
  const shown: TaxSelection =
    report === null
      ? (asked ?? { id: 'quarter' })
      : report.period.id === 'custom'
        ? { id: 'custom', from: report.period.from, to: report.period.to }
        : { id: report.period.id };
  return (
    <section aria-label={t('page-name', { page: title })} className="flex min-w-0 flex-col gap-4">
      <TaxFrame
        title={title}
        selection={shown}
        today={today}
        zone={zone}
        fields={result.kind === 'invalid' ? result.fields : []}
        canExport={keys.export}
        hasFigure={report !== null && (report.own.figures ?? report.own.income) !== null}
      >
        {report === null ? (
          result.kind === 'error' ? (
            <RetryError height={280} />
          ) : (
            <p className="m-0 text-sm text-fg-secondary">
              {t(result.kind === 'invalid' ? 'tax.choose' : 'no-access')}
            </p>
          )
        ) : (
          <DashboardGrid>
            <GridItem>
              <OwnTaxCard report={report} canOpenSettings={keys.settings} />
            </GridItem>
            <GridItem>
              <SellersTaxCard
                report={report}
                list={
                  keys.sellers ? (
                    <SellersTaxList
                      selection={shown}
                      currency={report.currency}
                      canExport={keys.export}
                      csrfToken={csrfToken}
                      accountId={accountId}
                      marketId={marketId}
                      paging={paging}
                    />
                  ) : null
                }
              />
            </GridItem>
          </DashboardGrid>
        )}
      </TaxFrame>
    </section>
  );
}
