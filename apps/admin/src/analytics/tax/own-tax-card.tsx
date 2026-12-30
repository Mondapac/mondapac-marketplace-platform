import { Banner, DashboardCard } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { kpiMinor, longDay, longDays } from '../../dashboard/kpi-format.ts';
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

function Missing({
  figures,
  currency,
}: {
  readonly figures: OwnTaxFigures;
  readonly currency: string;
}) {
  const t = useTranslations('analytics.tax.own.missing');
  const amount = useAmount(currency);
  const documents = figures.rows.reduce((all, { missing }) => all + missing, 0);
  const charged = figures.deliveryTaxWhileNotRegistered;
  const lines = [
    figures.waiting > 0 ? t('waiting', { count: figures.waiting }) : null,
    documents > 0 ? t('documents', { count: documents }) : null,
    figures.ordersWithUnknownFees > 0 ? t('fees', { count: figures.ordersWithUnknownFees }) : null,
    figures.feesInOtherCurrencies > 0
      ? t('currencies', { count: figures.feesInOtherCurrencies })
      : null,
    figures.notClaimedInOtherCurrencies > 0
      ? t('currencies-not-claimed', { count: figures.notClaimedInOtherCurrencies })
      : null,
    charged === '0' ? null : t('charged', { amount: amount(charged) }),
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
// Below `sm` a row is stacked: its name, then each amount beside the name of its column.
const ROW = 'flex flex-col gap-1 px-4 py-3 sm:table-row';
const NAME = 'text-start sm:px-4 sm:py-3';
const AMOUNT =
  'flex justify-between gap-4 text-end tabular-nums before:font-normal before:text-fg-muted before:content-[attr(data-label)] sm:table-cell sm:whitespace-nowrap sm:px-4 sm:py-3 sm:before:content-none';

function Figures({
  figures,
  currency,
}: {
  readonly figures: OwnTaxFigures;
  readonly currency: string;
}) {
  const t = useTranslations('analytics.tax.own');
  const amount = useAmount(currency);
  const { rows, totals, incomplete } = figures;
  const toPay = totals?.toPay ?? null;
  const result = toPay !== null && isNegative(toPay) ? t('refund-due') : t('to-pay');
  const unknown = <span className="text-fg-secondary">{t('unknown-tax')}</span>;
  return (
    <>
      {totals === null ? null : (
        <div className="grid gap-3 sm:grid-cols-3">
          {(
            [
              [t('collected'), totals.collected],
              [t('paid'), totals.paid],
              [result, toPay === null ? null : size(toPay)],
            ] as const
          ).map(([label, value]) => (
            <Tile
              key={label}
              label={label}
              hint={incomplete && value !== null ? t('so-far') : undefined}
            >
              {value === null ? (
                <span className="text-lg font-medium text-fg-secondary">{t('unknown-tax')}</span>
              ) : (
                <span className={FIGURE}>{amount(value)}</span>
              )}
            </Tile>
          ))}
        </div>
      )}
      <Missing figures={figures} currency={currency} />
      <div className="overflow-x-auto rounded-md border border-line">
        <table className="block w-full text-sm sm:table">
          <caption className="sr-only">{t('caption')}</caption>
          <thead className="hidden bg-muted text-fg-muted sm:table-header-group">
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
          <tbody className="block divide-y divide-line-row sm:table-row-group">
            {rows.map(({ id, net, tax, waitsForAdviser, missing, notClaimed }) => (
              <tr key={id} className={ROW}>
                <th scope="row" className={`${NAME} font-medium text-fg sm:font-normal`}>
                  {t(`row.${id}`)}
                  {missing === 0 ? null : (
                    <span className={`block font-normal ${MUTED}`}>
                      {t('row-missing', { count: missing })}
                    </span>
                  )}
                  {notClaimed === 0 || net === null ? null : (
                    <span className={`block font-normal ${MUTED}`}>
                      {t('row-not-claimed', { count: notClaimed })}
                    </span>
                  )}
                </th>
                <td className={AMOUNT} data-label={t('col.net')}>
                  {net === null ? unknown : amount(net)}
                </td>
                <td className={AMOUNT} data-label={t('col.tax')}>
                  {tax !== null ? (
                    amount(tax)
                  ) : waitsForAdviser ? (
                    <span className="text-fg-secondary">{t('waits')}</span>
                  ) : (
                    unknown
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          {totals === null ? null : (
            <tfoot className="block border-t border-line font-semibold text-fg sm:table-footer-group">
              <tr className={ROW}>
                <th scope="row" className={NAME}>
                  {incomplete && toPay !== null ? t('total-so-far', { label: result }) : result}
                </th>
                <td className="hidden sm:table-cell" />
                <td className={AMOUNT} data-label={t('col.tax')}>
                  {toPay === null ? unknown : amount(size(toPay))}
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </>
  );
}

function Registered({
  figures,
  currency,
}: {
  readonly figures: OwnTaxFigures;
  readonly currency: string;
}) {
  const t = useTranslations('analytics.tax.own');
  const locale = useLocale();
  const { since, counted } = figures;
  const day = (value: string) => longDay(value, locale);
  return (
    <>
      <p className="m-0 text-sm text-fg-secondary">
        {[
          ...(since === null ? [] : [t('registered-since', { day: day(since) })]),
          ...(counted ?? []).map(({ from, to }) => t('counted', { from: day(from), to: day(to) })),
        ].join(' ')}
      </p>
      <Figures figures={figures} currency={currency} />
      <p className={`m-0 ${MUTED}`}>{t('note')}</p>
    </>
  );
}

/** Whether a row counted anything: with a charged delivery tax alone the table would be all zeros. */
const hasRows = ({ rows }: OwnTaxFigures) =>
  rows.some(({ net, tax, missing }) => net !== '0' || tax !== '0' || missing > 0);

function NotRegistered({
  income,
  figures,
  currency,
}: {
  readonly income: OwnIncome;
  /** What the period still holds of the time Mondapac was registered, or charged without being it. */
  readonly figures: OwnTaxFigures | null;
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
          {income.refunded === '0'
            ? null
            : t(income.refundsTakenOff ? 'refunded-off' : 'refunded', {
                amount: amount(income.refunded),
              })}
        </p>
      </div>
      {limit === null || state === null || state === 'below' ? null : (
        <Banner
          tone={state === 'over' ? 'critical' : 'attention'}
          title={t(`${state}`, { limit: amount(limit) })}
        />
      )}
      {figures === null ? null : hasRows(figures) ? (
        <>
          <p className="m-0 text-sm text-fg-secondary">{t('still-counts')}</p>
          <Figures figures={figures} currency={currency} />
        </>
      ) : (
        <Missing figures={figures} currency={currency} />
      )}
      <p className={`m-0 ${MUTED}`}>{t('note')}</p>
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
  const locale = useLocale();
  const { own, currency, period } = report;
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
  } else if (own.status === 'registered' && own.figures !== null) {
    body = <Registered figures={own.figures} currency={currency} />;
  } else if (own.income !== null) {
    body = (
      <>
        <p className="m-0 text-sm text-fg-secondary">
          {t(own.figures === null ? 'not-registered' : 'not-registered-now')}
        </p>
        <NotRegistered income={own.income} figures={own.figures} currency={currency} />
      </>
    );
  }
  return (
    <DashboardCard
      id="tax-own"
      title={t('title')}
      scope={t('scope', { days: longDays(period, locale) })}
    >
      <div className="flex min-w-0 flex-col gap-4">{body}</div>
    </DashboardCard>
  );
}
