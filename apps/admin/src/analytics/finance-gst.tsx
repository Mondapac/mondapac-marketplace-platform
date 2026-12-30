import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { HighlightRetry } from '../dashboard/highlight-retry.tsx';
import { kpiMoney } from '../dashboard/kpi-format.ts';
import type { AdminKpis, KpiMoney } from '../dashboard/kpi-types.ts';
import { analyticsHref } from './pages.ts';

type Tax = NonNullable<NonNullable<AdminKpis['highlights']>['tax']>;
type TaxKpis = Extract<Tax, { readonly status: 'ok' }>['kpis'];

export const isZero = (money: KpiMoney): boolean => /^-?0+$/.test(money.amountMinor);

export const negated = (money: KpiMoney): KpiMoney => ({
  ...money,
  amountMinor: money.amountMinor.startsWith('-')
    ? money.amountMinor.slice(1)
    : isZero(money)
      ? money.amountMinor
      : `-${money.amountMinor}`,
});

/** The three amounts, as the Tax report says them; a side that nobody knows is never 0. */
function Amounts({ kpis, titleId }: { readonly kpis: TaxKpis; readonly titleId: string }) {
  const t = useTranslations('dashboard.kpis.breakdown.gst');
  const tax = useTranslations('dashboard.highlights.tax');
  const locale = useLocale();
  const { collected, paid, toPay, waitingSides, incomplete } = kpis;
  const isRefund = toPay !== null && toPay.amountMinor.startsWith('-');
  const text = (money: KpiMoney | null, unknown: string): ReactNode =>
    money === null ? (
      <span className="font-normal text-fg-secondary">{unknown}</span>
    ) : (
      <span className="whitespace-nowrap">{kpiMoney(money, locale)}</span>
    );
  const side = (id: (typeof waitingSides)[number]) =>
    waitingSides.includes(id) ? tax('waits') : t('unknown');
  /** An amount that lacks something never stands as if it were complete. */
  const soFar = (money: KpiMoney | null): ReactNode =>
    incomplete && money !== null ? (
      <span className="block text-xs font-normal text-fg-muted">{tax('incomplete')}</span>
    ) : null;
  const rows = [
    ['collected', collected, text(collected, side('collected'))],
    ['paid', paid, text(paid === null ? null : negated(paid), side('paid'))],
  ] as const;
  const name = 'py-3 pe-4 text-start align-top font-normal text-fg';
  const amount = 'py-3 text-end rtl:text-start align-top font-medium tabular-nums text-fg';
  return (
    <div className="min-w-0 overflow-x-auto">
      <table className="w-full text-sm" aria-labelledby={titleId}>
        <thead className="sr-only">
          <tr>
            <th scope="col">{t('col.item')}</th>
            <th scope="col">{t('col.amount')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([id, money, value]) => (
            <tr key={id} className="border-b border-line-row">
              <th scope="row" className={name}>
                {t(id)}
                {soFar(money)}
              </th>
              <td className={amount}>{value}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className={`${name} font-semibold`}>
              {t(isRefund ? 'refund-due' : 'to-pay')}
              {soFar(toPay)}
            </th>
            <td className={`${amount} font-semibold`}>
              {text(isRefund ? negated(toPay) : toPay, t('unknown'))}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** Why there is no amount, in the words of the dashboard's tile; null: there is one. */
function useWhyNone(): (kpis: TaxKpis) => string | null {
  const t = useTranslations('dashboard.highlights.tax');
  return ({ status, history, collected, paid, waiting }) => {
    if (status === 'unknown') return t('not-set');
    if (status === 'not-registered') return t('not-registered');
    if (history === 'running' || history === 'failed') return t(history);
    if (collected !== null || paid !== null) return null;
    return t(waiting > 0 ? 'waits' : 'not-recorded');
  };
}

/**
 * Mondapac's own GST of the shown days, under the parts of net revenue and never one of them: the
 * figures of Analytics > Tax, for whoever may open that page.
 */
export function GstBeside({ value }: { readonly value: AdminKpis }) {
  const t = useTranslations('dashboard.kpis.breakdown.gst');
  const dashboard = useTranslations('dashboard');
  const whyNone = useWhyNone();
  const tax = value.highlights?.tax ?? null;
  const days = value.period?.current;
  if (tax === null || days === undefined) return null;
  const titleId = 'net-breakdown-gst';
  const why = tax.status === 'ok' ? whyNone(tax.kpis) : null;
  return (
    <section aria-labelledby={titleId} className="mt-4 border-t border-line pt-4">
      <h3 id={titleId} className="m-0 text-sm font-semibold text-fg">
        {t('title')}
      </h3>
      {tax.status === 'error' ? (
        <div className="py-3">
          <p role="alert" className="m-0 text-sm text-critical-fg">
            {dashboard('highlights.failed', { figure: t('title') })}
          </p>
          <HighlightRetry
            label={dashboard('kpis.retry')}
            name={dashboard('highlights.retry-name', { page: t('title') })}
          />
        </div>
      ) : why === null ? (
        <Amounts kpis={tax.kpis} titleId={titleId} />
      ) : (
        <p className="m-0 py-3 text-sm text-fg-secondary">{why}</p>
      )}
      <p className="m-0 text-xs text-fg-muted">
        {tax.status === 'ok' && why === null ? `${t('note')} ` : null}
        <a
          className="font-medium text-link underline"
          // The Tax page has periods of its own: it opens on the very days of the figure.
          href={analyticsHref('tax', { id: 'custom', from: days.from, to: days.to })}
        >
          {t('report')}
        </a>
      </p>
    </section>
  );
}
