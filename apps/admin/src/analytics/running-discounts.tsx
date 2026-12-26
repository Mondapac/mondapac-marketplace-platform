import { Badge, ChartEmpty, DashboardCard, formatCount } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { kpiMoney, kpiRate } from '../dashboard/kpi-format.ts';
import { CardSkeleton, Slot, part, useRange, type CardProps } from '../dashboard/kpi-parts.tsx';
import { Hint, MUTED, failedCard, joined } from '../dashboard/kpi-phase2.tsx';
import type { RunningBudget, RunningDiscount } from '../dashboard/kpi-types.ts';
import { PROMOTIONS_HREF, PROMOTIONS_SETTINGS_HREF, promotionHref } from '../promotions/types.ts';
import { shortDateInZone } from '../shared/format.ts';

const LINK = 'break-words font-medium text-link underline';
const TH = 'px-4 py-3 font-medium';
const TD = 'px-4 py-3 align-top';

const BAR: Readonly<Record<RunningBudget['level'], string>> = {
  ok: 'bg-chart-series',
  warning: 'bg-attention-fg',
  'used-up': 'bg-critical-fg',
};

/** How much of its budget a discount used; the words say what the bar's colour does. */
function BudgetUsed({ budget }: { readonly budget: RunningBudget | null }) {
  const t = useTranslations('analytics.marketing.running.budget');
  const locale = useLocale();
  if (budget === null) return <span className={MUTED}>{t('none')}</span>;
  return (
    <span className="flex min-w-0 flex-col gap-1.5">
      <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="tabular-nums text-fg">
          {kpiRate(budget.percent * 100, locale)}{' '}
          <span className={MUTED}>
            {t(budget.period === 'month' ? 'of-month' : 'of', {
              amount: kpiMoney(budget.amount, locale),
            })}
          </span>
        </span>
        {budget.level === 'ok' ? null : (
          <Badge tone={budget.level === 'warning' ? 'attention' : 'critical'}>
            {t(budget.level)}
          </Badge>
        )}
      </span>
      <span aria-hidden="true" className="block h-2 overflow-hidden rounded-full bg-chart-track">
        <span
          className={`block h-full rounded-full ${BAR[budget.level]}`}
          style={{ width: `${budget.percent}%` }}
        />
      </span>
    </span>
  );
}

/** What a row says of its discount, in the words both layouts share. */
function useRowWords(zone: string) {
  const t = useTranslations('analytics.marketing');
  const promotions = useTranslations('promotions');
  const locale = useLocale();
  return (row: RunningDiscount) => {
    const { figures, seller } = row;
    const typeName =
      row.type === 'FIRST_ORDER'
        ? t('running.setting.first-order')
        : promotions(`type.${row.type}`);
    return {
      name: row.name ?? typeName,
      about:
        row.source === 'market-setting'
          ? t('running.setting.label')
          : seller === null
            ? typeName
            : (seller.storeName ?? promotions('store-unknown', { id: seller.id.slice(0, 8) })),
      ends: row.endsAt === null ? null : shortDateInZone(row.endsAt, locale, zone, true),
      figures:
        figures.status === 'available'
          ? {
              orders: formatCount(figures.orders, false, locale),
              count: figures.orders,
              sales:
                figures.sales === null
                  ? t('running.sales-unknown')
                  : kpiMoney(figures.sales, locale),
              // With no sales at all the words above say it already.
              incomplete: figures.salesIncomplete && figures.sales !== null,
              cost: kpiMoney(figures.cost, locale),
            }
          : null,
      missing: t(figures.status === 'preparing' ? 'preparing' : 'not-enough'),
    };
  };
}

function Name({
  row,
  name,
  canOpenSettings,
}: {
  readonly row: RunningDiscount;
  readonly name: string;
  readonly canOpenSettings: boolean;
}) {
  const href =
    row.source === 'promotion'
      ? promotionHref(row.key)
      : canOpenSettings
        ? PROMOTIONS_SETTINGS_HREF
        : null;
  return href === null ? (
    <span className="break-words font-medium text-fg">
      <bdi>{name}</bdi>
    </span>
  ) : (
    <a className={LINK} href={href}>
      <bdi>{name}</bdi>
    </a>
  );
}

interface RowsProps {
  readonly caption: string;
  readonly rows: readonly RunningDiscount[];
  readonly zone: string;
  readonly canOpenSettings: boolean;
}

/** From 1280 px, where the seven columns have room. */
function Table({ caption, rows, zone, canOpenSettings }: RowsProps) {
  const t = useTranslations('analytics.marketing.running');
  const words = useRowWords(zone);
  return (
    <div className="relative overflow-x-auto max-xl:hidden">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-muted text-start text-fg-secondary">
          <tr>
            <th scope="col" className={`${TH} text-start`}>
              {t('col.name')}
            </th>
            <th scope="col" className={`${TH} text-start`}>
              {t('col.payer')}
            </th>
            <th scope="col" className={`${TH} text-end rtl:text-start`}>
              {t('col.orders')}
            </th>
            <th scope="col" className={`${TH} text-end rtl:text-start`}>
              {t('col.sales')}
            </th>
            <th scope="col" className={`${TH} text-end rtl:text-start`}>
              {t('col.cost')}
            </th>
            <th scope="col" className={`${TH} w-60 text-start`}>
              {t('col.budget')}
            </th>
            <th scope="col" className={`${TH} text-end rtl:text-start`}>
              {t('col.ends')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const { name, about, ends, figures, missing } = words(row);
            return (
              <tr key={row.key} className="border-t border-line-row">
                <th scope="row" className={`${TD} text-start font-normal`}>
                  <Name row={row} name={name} canOpenSettings={canOpenSettings} />
                  <span className={`block break-words ${MUTED}`}>{about}</span>
                </th>
                <td className={`${TD} whitespace-nowrap text-fg`}>{t(`payer.${row.payer}`)}</td>
                {figures === null ? (
                  <td colSpan={3} className={`${TD} text-end rtl:text-start text-fg-secondary`}>
                    {missing}
                  </td>
                ) : (
                  <>
                    <td className={`${TD} text-end rtl:text-start tabular-nums text-fg`}>
                      {figures.orders}
                    </td>
                    <td className={`${TD} text-end rtl:text-start tabular-nums text-fg`}>
                      {figures.sales}
                      {figures.incomplete ? (
                        <span className={`block ${MUTED}`}>{t('sales-incomplete')}</span>
                      ) : null}
                    </td>
                    <td className={`${TD} text-end rtl:text-start tabular-nums text-fg`}>
                      {figures.cost}
                    </td>
                  </>
                )}
                <td className={TD}>
                  <BudgetUsed budget={row.budget} />
                </td>
                <td className={`${TD} whitespace-nowrap text-end rtl:text-start text-fg`}>
                  {ends ?? t('no-end')}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Below 1280 px: one block for each discount. */
function List({ caption, rows, zone, canOpenSettings }: RowsProps) {
  const t = useTranslations('analytics.marketing.running');
  const words = useRowWords(zone);
  return (
    <ul aria-label={caption} className="flex flex-col px-4 pb-4 text-sm xl:hidden">
      {rows.map((row) => {
        const { name, about, ends, figures, missing } = words(row);
        return (
          <li key={row.key} className="flex flex-col gap-2 border-t border-line-row py-3 last:pb-0">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <Name row={row} name={name} canOpenSettings={canOpenSettings} />
                <p className={`m-0 break-words ${MUTED}`}>
                  {joined(about, t(`pays.${row.payer}`))}
                </p>
              </div>
              {figures === null ? (
                <p className="m-0 shrink-0 text-end text-fg-secondary">{missing}</p>
              ) : (
                <div className="shrink-0 text-end">
                  <p className="m-0 font-semibold tabular-nums text-fg">{figures.sales}</p>
                  <p className={`m-0 ${MUTED}`}>{t('orders', { count: figures.count })}</p>
                </div>
              )}
            </div>
            <BudgetUsed budget={row.budget} />
            <p className={`m-0 ${MUTED}`}>
              {joined(
                figures === null ? null : t('cost', { amount: figures.cost }),
                ends === null ? t('no-end') : t('ends', { day: ends }),
                figures?.incomplete ? t('sales-incomplete') : null,
              )}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The discounts running now with what each sold and cost in the period: the five with the most sales.
 * The rows do not add up, because an order with two discounts is in both.
 */
export function RunningDiscountsCard({
  source,
  allowed,
  zone,
  canOpenPromotions,
  canOpenSettings,
}: Omit<CardProps, 'period'> & {
  /** The IANA zone of the end dates (ADR-0005). */
  readonly zone: string;
  readonly canOpenPromotions: boolean;
  readonly canOpenSettings: boolean;
}) {
  const t = useTranslations('analytics.marketing.running');
  const range = useRange();
  const frame = { id: 'analytics-running-discounts', title: t('title') };
  return (
    <Slot source={source} fallback={<CardSkeleton {...frame} height={260} />}>
      {(result) => {
        const running = part(result, allowed.discounts, (value) => value.runningDiscounts);
        if (running.kind === 'hidden') return null;
        if (running.kind === 'failed') return failedCard(frame);
        const { rows, running: total } = running.kpis;
        const table = { caption: frame.title, rows, zone, canOpenSettings };
        return (
          <DashboardCard
            {...frame}
            scope={joined(
              total === 0
                ? null
                : rows.length < total
                  ? t('scope-some', { shown: rows.length, total })
                  : t('scope', { total }),
              range(running.value),
            )}
            {...(canOpenPromotions
              ? { action: { href: `${PROMOTIONS_HREF}?view=active`, label: t('action') } }
              : {})}
            titleAdornment={<Hint name={frame.title} definition={t('definition')} />}
            flush={rows.length > 0}
          >
            {rows.length === 0 ? (
              <ChartEmpty height={120} message={t('empty')} />
            ) : (
              <>
                <Table {...table} />
                <List {...table} />
              </>
            )}
          </DashboardCard>
        );
      }}
    </Slot>
  );
}
