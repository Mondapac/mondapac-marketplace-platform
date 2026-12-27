import { Banner, DashboardCard } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { kpiMinor, longDay } from '../../dashboard/kpi-format.ts';
import { FIGURE, MUTED, Tile } from '../../dashboard/kpi-phase2.tsx';
import { TAX_SETTINGS_HREF } from '../../tax/settings-types.ts';
import type { OwnIncome, OwnTaxFigures, TaxReport } from './types.ts';

const isNegative = (amount: string) => amount.startsWith('-');
/** The amount without its sign: "GST refund due" is said in words, never as a negative. */
const size = (amount: string) => amount.replace('-', '');

export function useAmount(currency: string) {
  const locale = useLocale();
  return (amount: string) => kpiMinor(amount, currency, locale);
}

/** Why a part has no figure yet: older orders are being read, or some could not be. */
export function HistoryNote({ history }: { readonly history: 'running' | 'failed' }) {
  const t = useTranslations('analytics.tax.history');
  return (
    <Banner tone={history === 'failed' ? 'attention' : 'info'} title={t(`${history}.title`)}>
      <p>{t(`${history}.body`)}</p>
    </Banner>
  );
}

function Missing({ figures }: { readonly figures: OwnTaxFigures }) {
  const t = useTranslations('analytics.tax.own.missing');
  const documents = figures.rows.reduce((all, { missing }) => all + missing, 0);
  const lines = [
    figures.waiting > 0 ? t('waiting', { count: figures.waiting }) : null,
    documents > 0 ? t('documents', { count: documents }) : null,
    figures.ordersWithUnknownFees > 0 ? t('fees', { count: figures.ordersWithUnknownFees }) : null,
    figures.feesInOtherCurrencies > 0
      ? t('currencies', { count: figures.feesInOtherCurrencies })
      : null,
  ].filter((line) => line !== null);
  if (lines.length === 0) return null;
  return (
    <Banner tone="attention" title={t('title')}>
      <ul className="m-0 list-disc ps-5">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </Banner>
  );
}

const HEAD = 'px-4 py-2 text-end font-medium';
const AMOUNT = 'whitespace-nowrap px-4 py-3 text-end tabular-nums';

function Registered({
  figures,
  currency,
}: {
  readonly figures: OwnTaxFigures;
  readonly currency: string;
}) {
  const t = useTranslations('analytics.tax.own');
  const locale = useLocale();
  const amount = useAmount(currency);
  const { rows, totals, incomplete, counted } = figures;
  const day = (value: string) => longDay(value, locale);
  const isRefund = totals !== null && isNegative(totals.toPay);
  const result = isRefund ? t('refund-due') : t('to-pay');
  return (
    <>
      <p className="m-0 text-sm text-fg-secondary">
        {t('registered-since', { day: day(figures.since) })}
        {counted === null ? null : (
          <>
            {' '}
            {counted
              .map(({ from, to }) => t('counted', { from: day(from), to: day(to) }))
              .join(' ')}
          </>
        )}
      </p>
      {totals === null ? null : (
        <div className="grid gap-3 sm:grid-cols-3">
          {(
            [
              [t('collected'), totals.collected],
              [t('paid'), totals.paid],
              [result, size(totals.toPay)],
            ] as const
          ).map(([label, value]) => (
            <Tile key={label} label={label} hint={incomplete ? t('so-far') : undefined}>
              <span className={FIGURE}>{amount(value)}</span>
            </Tile>
          ))}
        </div>
      )}
      <Missing figures={figures} />
      <div className="overflow-x-auto rounded-md border border-line">
        <table className="w-full text-sm">
          <caption className="sr-only">{t('caption')}</caption>
          <thead className="bg-muted text-fg-muted">
            <tr>
              <th scope="col" className="px-4 py-2 text-start font-medium">
                {t('col.item')}
              </th>
              <th scope="col" className={HEAD}>
                {t('col.net')}
              </th>
              <th scope="col" className={HEAD}>
                {t('col.tax')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line-row">
            {rows.map(({ id, net, tax, waitsForAdviser, missing }) => (
              <tr key={id}>
                <th scope="row" className="px-4 py-3 text-start font-normal text-fg">
                  {t(`row.${id}`)}
                  {missing === 0 ? null : (
                    <span className={`block ${MUTED}`}>{t('row-missing', { count: missing })}</span>
                  )}
                </th>
                <td className={AMOUNT}>{amount(net)}</td>
                <td className={AMOUNT}>
                  {tax !== null ? (
                    amount(tax)
                  ) : (
                    <span className="whitespace-normal text-fg-secondary">
                      {t(waitsForAdviser ? 'waits' : 'unknown-tax')}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          {totals === null ? null : (
            <tfoot className="border-t border-line font-semibold text-fg">
              <tr>
                <th scope="row" className="px-4 py-3 text-start">
                  {incomplete ? t('total-so-far', { label: result }) : result}
                </th>
                <td />
                <td className={AMOUNT}>{amount(size(totals.toPay))}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <p className={`m-0 ${MUTED}`}>{t('note')}</p>
    </>
  );
}

function NotRegistered({
  income,
  currency,
}: {
  readonly income: OwnIncome;
  readonly currency: string;
}) {
  const t = useTranslations('analytics.tax.own.income');
  const locale = useLocale();
  const amount = useAmount(currency);
  const { limit, state } = income;
  return (
    <>
      <div className="flex flex-col gap-1">
        <p className="m-0 text-lg font-semibold tabular-nums text-fg">
          {limit === null
            ? t('no-limit', { income: amount(income.income) })
            : t('of-limit', { income: amount(income.income), limit: amount(limit) })}
        </p>
        <p className={`m-0 ${MUTED}`}>
          {t('about', {
            from: longDay(income.days.from, locale),
            to: longDay(income.days.to, locale),
          })}{' '}
          {income.refunded === '0' ? null : t('refunded', { amount: amount(income.refunded) })}
        </p>
      </div>
      {limit === null || state === null || state === 'below' ? null : (
        <Banner
          tone={state === 'over' ? 'critical' : 'attention'}
          title={t(`${state}`, { limit: amount(limit) })}
        />
      )}
    </>
  );
}

/** What Mondapac owes of its own GST: an estimate from the platform's records, never a tax return. */
export function OwnTaxCard({
  report,
  canOpenSettings,
}: {
  readonly report: TaxReport;
  readonly canOpenSettings: boolean;
}) {
  const t = useTranslations('analytics.tax.own');
  const { own, currency } = report;
  let body: ReactNode;
  if (own.status === 'unknown') {
    body = (
      <Banner tone="attention" title={t('not-set.title')}>
        <p>
          {t('not-set.body')}{' '}
          {canOpenSettings ? (
            <a className="font-medium text-link underline" href={TAX_SETTINGS_HREF}>
              {t('not-set.action')}
            </a>
          ) : null}
        </p>
      </Banner>
    );
  } else if (own.history === 'running' || own.history === 'failed') {
    body = <HistoryNote history={own.history} />;
  } else if (own.figures !== null) {
    body = <Registered figures={own.figures} currency={currency} />;
  } else if (own.income !== null) {
    body = (
      <>
        <p className="m-0 text-sm text-fg-secondary">{t('not-registered')}</p>
        <NotRegistered income={own.income} currency={currency} />
      </>
    );
  }
  return (
    <DashboardCard id="tax-own" title={t('title')} scope={t('scope')}>
      <div className="flex min-w-0 flex-col gap-4">{body}</div>
    </DashboardCard>
  );
}
