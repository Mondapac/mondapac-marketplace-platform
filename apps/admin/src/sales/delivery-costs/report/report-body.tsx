'use client';

import {
  Banner,
  BarList,
  CARD_TABLE,
  DashboardCard,
  DashboardGrid,
  DefinitionHint,
  EmptyState,
  GridItem,
  KpiCard,
  LineAreaChart,
  type StatDeltaProps,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { Fragment } from 'react';
import {
  guardDelta,
  kpiDayLabel,
  kpiDelta,
  kpiMajor,
  kpiMinor,
  longDay,
  minorToMajor,
  PERIOD_KEY,
} from '../../../dashboard/kpi-format.ts';
import type { KpiSelection } from '../../../dashboard/kpi-range.ts';
import { listText, midSentenceStart } from '../../../shared/intl.ts';
import type { ListLink } from '../list-link.ts';
import { IN_RESULT, reportHref, rowsHref } from './report-href.ts';
import { ReportBreakdown } from './report-breakdown.tsx';
import { axisMajor, rangeLabel, signedMinor } from './report-format.ts';
import { ResultBridge } from './result-bridge.tsx';
import type { DeliveryReport } from './report-types.ts';

type PeriodKey = 'days30';
/** The address of the rows behind a figure; null when the session may not open them. */
type RowsLink = ((query: ListLink['query'], day?: string) => string) | null;
const LOSS_REASONS = [
  'free-delivery',
  'refunded',
  'courier-changed',
  'courier-fees',
  'invoice-difference',
  'credited-to-stores',
  'price-below-quote',
] as const;
const FREE_REASONS = ['threshold', 'offer', 'both', 'not-recorded'] as const;
const NOT_IN_RESULT = [
  ['waiting', 'waiting'],
  ['unknown', 'unknown'],
  ['notRecorded', 'not-recorded'],
] as const;

/** One card's "?" with the words of `help`. */
function Help({ title, text }: { readonly title: string; readonly text: string }) {
  const t = useTranslations('dashboard.kpis.def');
  return <DefinitionHint label={t('what', { name: title })} definition={text} />;
}

/** Charges the courier billed that are in dispute, so in no figure; null when there are none. */
function useBilledNotCounted({ billedNotCounted, currency }: DeliveryReport): string | null {
  const t = useTranslations('delivery-costs.report');
  const locale = useLocale();
  const { charges, amount } = billedNotCounted;
  if (charges === 0) return null;
  return t('billed-not-counted', { count: charges, amount: kpiMinor(amount, currency, locale) });
}

/** What is not in the figures, and how many courier costs are confirmed or still an estimate. */
function ResultNote({
  report,
  rows,
}: {
  readonly report: DeliveryReport;
  readonly rows: RowsLink;
}) {
  const t = useTranslations('delivery-costs.report.note');
  const billed = useBilledNotCounted(report);
  const { deliveries, confirmedDeliveries, estimatedDeliveries } = report.totals;
  const parts = NOT_IN_RESULT.filter(([field]) => report.notInResult[field] > 0);
  return (
    <Banner tone="info">
      <p>
        {parts.length === 0 ? null : (
          <>
            <strong className="font-semibold">{t('not-in-result')}</strong>{' '}
            {parts.map(([field, key], index) => {
              const text = t(key, { count: report.notInResult[field] });
              return (
                <Fragment key={key}>
                  {index === 0 ? null : ' · '}
                  {rows === null ? (
                    text
                  ) : (
                    <a
                      className="text-link underline"
                      href={rows({ filters: { costStatus: key } })}
                    >
                      {text}
                    </a>
                  )}
                </Fragment>
              );
            })}
            .{' '}
          </>
        )}
        {confirmedDeliveries === 0
          ? t('estimates')
          : t('confirmed', { confirmed: confirmedDeliveries, estimated: estimatedDeliveries })}
        {/* With deliveries, the bridge card says this under the result. */}
        {deliveries > 0 || billed === null ? null : ` ${billed}`}
      </p>
    </Banner>
  );
}

/** Older deliveries are still being added: the shown days, or the ones compared with, lack some. */
function HistoryNote({ report }: { readonly report: DeliveryReport }) {
  const t = useTranslations('delivery-costs.report.history');
  const locale = useLocale();
  const { finished, completeFrom } = report.history;
  if (finished || (completeFrom !== null && completeFrom <= report.period.previous.from)) {
    return null;
  }
  return (
    <Banner tone="attention" title={t('title')}>
      <p>
        {completeFrom === null
          ? t('not-started')
          : t('from', { day: longDay(completeFrom, locale) })}
      </p>
    </Banner>
  );
}

function Kpis({
  report,
  selection,
}: {
  readonly report: DeliveryReport;
  readonly selection: KpiSelection;
}) {
  const t = useTranslations('delivery-costs.report.kpi');
  const k = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const { totals, previous, changes, currency } = report;
  const period = PERIOD_KEY[selection.id] as PeriodKey;
  const money = (amount: string) => kpiMinor(amount, currency, locale);
  const change = (field: 'buyersPaid' | 'courierCost' | 'freeDelivery'): StatDeltaProps => {
    const delta =
      guardDelta(
        changes[field],
        { amountMinor: totals[field], currency },
        { amountMinor: previous[field], currency },
      ) ?? changes[field];
    return {
      value: kpiDelta(delta, 'percent', locale, (points) => k('delta.points', { points })),
      direction: delta.direction,
      // Free delivery is a choice and cost follows orders: up or down is neither good nor bad.
      sentiment: 'neutral',
      comparedWith: k(`compared.${period}`),
      ...(delta.state === 'na' ? { hint: k('delta.na') } : {}),
    };
  };
  const card = (key: 'result' | 'buyers-paid' | 'courier-cost' | 'free-delivery') => ({
    label: t(`${key}.label`),
    definition: t(`${key}.help`),
    definitionLabel: k('def.what', { name: t(`${key}.label`) }),
  });
  const cell = { span: 3, tabletSpan: 6, phoneSpan: 6, mobileOrder: 'kpi' } as const;
  return (
    <>
      <GridItem {...cell}>
        <KpiCard
          {...card('result')}
          icon="wallet"
          tile="blue"
          highlight
          value={signedMinor(totals.result, currency, locale)}
          badge={
            <span className="text-xs text-fg-muted">
              {previous.deliveries === 0
                ? t(`none-before.${period}`)
                : t(`before.${period}`, {
                    amount: signedMinor(previous.result, currency, locale),
                  })}
            </span>
          }
          scope={t('result.scope', {
            amount: signedMinor(totals.resultWithoutFreeDelivery, currency, locale),
          })}
        />
      </GridItem>
      <GridItem {...cell}>
        <KpiCard
          {...card('buyers-paid')}
          icon="receipt"
          tile="aqua"
          value={money(totals.buyersPaid)}
          delta={change('buyersPaid')}
          scope={t('buyers-paid.scope')}
        />
      </GridItem>
      <GridItem {...cell}>
        <KpiCard
          {...card('courier-cost')}
          icon="package"
          tile="violet"
          value={money(totals.courierCost)}
          delta={change('courierCost')}
          scope={t('courier-cost.scope', {
            amount: totals.averageCost === null ? '-' : money(totals.averageCost),
          })}
        />
      </GridItem>
      <GridItem {...cell}>
        <KpiCard
          {...card('free-delivery')}
          icon="tag"
          tile="slate"
          value={money(totals.freeDelivery)}
          delta={change('freeDelivery')}
          scope={t('free-delivery.scope', {
            free: totals.freeDeliveries,
            all: totals.deliveries,
          })}
        />
      </GridItem>
    </>
  );
}

function DailyCard({
  report,
  range,
  rows,
}: {
  readonly report: DeliveryReport;
  readonly range: string;
  readonly rows: RowsLink;
}) {
  const t = useTranslations('delivery-costs.report');
  const chart = useTranslations('dashboard.kpis.chart');
  const locale = useLocale();
  const { currency, daily } = report;
  const points = (field: 'buyersPaid' | 'courierCost') =>
    daily.map((day) => ({
      label: kpiDayLabel(day.day, locale),
      value: minorToMajor(day[field], currency, locale),
      ...(rows === null || day.deliveries === 0
        ? {}
        : {
            href: rows({ filters: IN_RESULT }, day.day),
            linkLabel: t('daily.open', { day: longDay(day.day, locale) }),
          }),
    }));
  return (
    <DashboardCard
      id="delivery-report-daily"
      title={t('daily.title')}
      titleAdornment={<Help title={t('daily.title')} text={t('daily.help')} />}
      scope={t('scope-daily', { range })}
    >
      <LineAreaChart
        title={t('daily.alt', { range })}
        points={points('buyersPaid')}
        compare={points('courierCost')}
        compareAs="measure"
        seriesLabel={t('kpi.buyers-paid.label')}
        compareLabel={t('kpi.courier-cost.label')}
        formatValue={(value) => kpiMajor(value, currency, locale)}
        formatTick={(value) => axisMajor(value, currency, locale)}
        area={false}
        height={330}
        labels={{
          viewAsTable: chart('table'),
          viewAsChart: chart('chart'),
          dateColumn: chart('date'),
          ...(rows === null
            ? {}
            : { openPoint: t('daily.open-point'), openPointLink: t('daily.open-point-link') }),
        }}
      />
    </DashboardCard>
  );
}

function BridgeCard({
  report,
  scope,
}: {
  readonly report: DeliveryReport;
  readonly scope: string;
}) {
  const t = useTranslations('delivery-costs.report.bridge');
  const kpi = useTranslations('delivery-costs.report.kpi');
  const locale = useLocale();
  const { currency } = report;
  const billed = useBilledNotCounted(report);
  return (
    <DashboardCard
      id="delivery-report-bridge"
      title={t('title')}
      titleAdornment={<Help title={t('title')} text={t('help')} />}
      scope={scope}
    >
      <ResultBridge
        label={t('title')}
        items={report.bridge.map(({ row, amount }) => {
          const known = t.has(`row.${row}` as 'row.margin');
          // A margin or a changed courier can go either way, and its line says which.
          const side = amount.startsWith('-') ? 'cost' : 'gain';
          const hint = [`hint.${row}.${side}`, `hint.${row}.any`].find((key) =>
            t.has(key as 'hint.margin.gain'),
          );
          return {
            id: row,
            label: known ? t(`row.${row}` as 'row.margin') : t('row.other'),
            hint: hint === undefined ? null : t(hint as 'hint.margin.gain'),
            value: Number(amount),
            display: signedMinor(amount, currency, locale),
          };
        })}
        total={{
          label: kpi('result.label'),
          display: signedMinor(report.totals.result, currency, locale),
        }}
        note={billed}
      />
    </DashboardCard>
  );
}

function FreeDeliveryCard({
  report,
  range,
  rows,
}: {
  readonly report: DeliveryReport;
  readonly range: string;
  readonly rows: RowsLink;
}) {
  const t = useTranslations('delivery-costs.report.free');
  const locale = useLocale();
  return (
    <DashboardCard
      id="delivery-report-free"
      title={t('title')}
      titleAdornment={<Help title={t('title')} text={t('help')} />}
      scope={range}
    >
      {report.freeDelivery.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('empty')}</p>
      ) : (
        <BarList
          label={t('title')}
          items={report.freeDelivery.map((row) => {
            const reason = FREE_REASONS.find((code) => code === row.reason);
            return {
              id: row.reason,
              label: t(`reason.${reason ?? 'other'}`),
              value: Number(row.amount),
              display: kpiMinor(row.amount, report.currency, locale),
              detail: t('deliveries', { count: row.deliveries }),
              // A reason this panel does not know has no filter to ask for.
              ...(rows === null || reason === undefined
                ? {}
                : { href: rows({ filters: { ...IN_RESULT, freeDelivery: reason } }) }),
            };
          })}
        />
      )}
    </DashboardCard>
  );
}

function LossesCard({
  report,
  range,
  selection,
  rows,
  canOpenOrders,
}: {
  readonly report: DeliveryReport;
  readonly range: string;
  readonly selection: KpiSelection;
  readonly rows: RowsLink;
  readonly canOpenOrders: boolean;
}) {
  const t = useTranslations('delivery-costs.report.losses');
  const unnamed = useTranslations('delivery-costs.report.breakdown')('unnamed-store');
  const locale = useLocale();
  const { biggestLosses, currency } = report;
  // Without the costs key the list cannot be narrowed to the losses: it opens on the same days.
  const viewAll =
    rows !== null
      ? rows({ tab: 'loss', sort: 'result', direction: 'asc' })
      : canOpenOrders
        ? rowsHref(selection, report.period.current, {})
        : null;
  // "Free delivery, courier changed": the reasons after the first start in lower case.
  const reasons = (codes: readonly string[]) =>
    listText(
      codes
        .map((code) => t(`reason.${LOSS_REASONS.find((known) => known === code) ?? 'other'}`))
        .map((text, i) => (i === 0 ? text : midSentenceStart(text, locale))),
      locale,
    );
  const figure = `${CARD_TABLE.labelled} whitespace-nowrap tabular-nums lg:text-end lg:rtl:text-start`;
  const heads = ['order', 'store', 'reason', 'buyer-paid', 'cost', 'result'] as const;
  return (
    <DashboardCard
      id="delivery-report-losses"
      title={t('title')}
      titleAdornment={<Help title={t('title')} text={t('help')} />}
      scope={range}
      {...(viewAll === null ? {} : { action: { href: viewAll, label: t('view-deliveries') } })}
      flush={biggestLosses.length > 0}
    >
      {biggestLosses.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('empty')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className={CARD_TABLE.table}>
            <caption className="sr-only">{t('title')}</caption>
            <thead className={CARD_TABLE.head}>
              <tr>
                {heads.map((head, i) => (
                  <th
                    key={head}
                    scope="col"
                    className={`px-4 py-3 font-medium ${i > 2 ? 'text-end rtl:text-start' : 'text-start'}`}
                  >
                    {t(`col.${head}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className={`${CARD_TABLE.body} border-t border-line-row`}>
              {biggestLosses.map((row) => {
                const name = row.reference ?? t('no-reference');
                return (
                  <tr key={row.sellerOrderId} className={CARD_TABLE.row}>
                    <th
                      scope="row"
                      className={`${CARD_TABLE.cell} text-start font-medium lg:whitespace-nowrap`}
                    >
                      {canOpenOrders ? (
                        <a
                          className="inline-flex min-h-11 items-center text-link underline lg:min-h-0"
                          href={`/orders/${encodeURIComponent(row.orderId)}`}
                        >
                          <bdi>{name}</bdi>
                        </a>
                      ) : (
                        name
                      )}
                    </th>
                    <td data-label={t('col.store')} className={CARD_TABLE.labelled}>
                      <span className="break-words">
                        <bdi>{row.storeName ?? unnamed}</bdi>
                      </span>
                    </td>
                    <td data-label={t('col.reason')} className={CARD_TABLE.labelled}>
                      <span>{reasons(row.reasons)}</span>
                    </td>
                    <td data-label={t('col.buyer-paid')} className={figure}>
                      <span>{kpiMinor(row.buyerPaid, currency, locale)}</span>
                    </td>
                    <td data-label={t('col.cost')} className={figure}>
                      <span>{kpiMinor(row.courierCost, currency, locale)}</span>
                    </td>
                    <td data-label={t('col.result')} className={figure}>
                      <span>{signedMinor(row.result, currency, locale)}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </DashboardCard>
  );
}

function NoDeliveries({
  report,
  selection,
}: {
  readonly report: DeliveryReport;
  readonly selection: KpiSelection;
}) {
  const t = useTranslations('delivery-costs.report.empty');
  const { waiting, unknown, notRecorded } = report.notInResult;
  const left = waiting + unknown + notRecorded;
  return (
    <EmptyState
      icon="package"
      title={left > 0 ? t('no-result') : t('title')}
      {...(left > 0 ? { body: t('no-result-body') } : {})}
      {...(selection.id === '30d'
        ? {}
        : {
            action: (
              <a
                className="inline-flex min-h-11 items-center font-medium text-link underline lg:min-h-0"
                href={reportHref({ id: '30d' })}
              >
                {t('days30')}
              </a>
            ),
          })}
    />
  );
}

/** The report of one period, once it has answered. */
export function ReportBody({
  report,
  selection,
  canOpenOrders,
  canOpenRows,
}: {
  readonly report: DeliveryReport;
  readonly selection: KpiSelection;
  /** The session holds the orders key: order links and the Deliveries tab. */
  readonly canOpenOrders: boolean;
  /** It holds the costs key as well: a figure opens its rows, which are chosen by their cost. */
  readonly canOpenRows: boolean;
}) {
  const t = useTranslations('delivery-costs.report');
  const locale = useLocale();
  const { waiting, unknown, notRecorded } = report.notInResult;
  const none = report.totals.deliveries === 0;
  const leftOut = waiting + unknown + notRecorded + report.billedNotCounted.charges;
  const range = rangeLabel(report.period.current, locale, (from, to) => t('range', { from, to }));
  const scope = t('scope', { range });
  const { current } = report.period;
  const rows: RowsLink = canOpenRows
    ? (query, day) =>
        rowsHref(selection, day === undefined ? current : { from: day, to: day }, query)
    : null;
  return (
    <div className="flex flex-col gap-4">
      <HistoryNote report={report} />
      {none && leftOut === 0 ? null : <ResultNote report={report} rows={rows} />}
      {none ? (
        <NoDeliveries report={report} selection={selection} />
      ) : (
        <DashboardGrid>
          <Kpis report={report} selection={selection} />
          <GridItem span={8} tabletSpan={12}>
            <DailyCard report={report} range={range} rows={rows} />
          </GridItem>
          <GridItem span={4} tabletSpan={12}>
            <BridgeCard report={report} scope={scope} />
          </GridItem>
          <GridItem>
            <ReportBreakdown report={report} scope={scope} rows={rows} />
          </GridItem>
          <GridItem span={4} tabletSpan={12}>
            <FreeDeliveryCard report={report} range={range} rows={rows} />
          </GridItem>
          <GridItem span={8} tabletSpan={12}>
            <LossesCard
              report={report}
              range={range}
              selection={selection}
              rows={rows}
              canOpenOrders={canOpenOrders}
            />
          </GridItem>
        </DashboardGrid>
      )}
    </div>
  );
}
