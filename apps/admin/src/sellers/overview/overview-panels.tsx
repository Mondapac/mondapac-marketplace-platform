'use client';

import { Badge, Card, type BadgeTone } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import {
  usePayoutWords,
  type PayoutSettingCode,
} from '../../commission-settings/payout-numbers.tsx';
import { formatMoney } from '../../pricing/format.ts';
import { useInstant } from '../../shared/panel-zone.tsx';
import { HEALTH_METRICS, type HealthBand, type SellerHealthRead } from '../health-types.ts';
import {
  HEALTHY_FROM,
  initialsOf,
  percentOfBps,
  trendPoints,
  type AttentionItem,
} from './overview-model.ts';
import type { OverviewData } from './overview-types.ts';
import type { SellerProgress } from '../progress-types.ts';
import { dateFormat } from '../../shared/intl.ts';

const BAND_TONE: Record<HealthBand, BadgeTone> = {
  healthy: 'success',
  'at-risk': 'attention',
  unhealthy: 'critical',
};
/** Ring and bar colours follow the band, from the status tokens (light and dark). */
const BAND_BAR: Record<HealthBand, string> = {
  healthy: 'bg-success-fg',
  'at-risk': 'bg-attention-solid',
  unhealthy: 'bg-critical-solid',
};
const BAND_STROKE: Record<HealthBand, string> = {
  healthy: 'text-success-fg',
  'at-risk': 'text-attention-solid',
  unhealthy: 'text-critical-solid',
};

const link = 'font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus';

/** A panel whose read failed or was not allowed: said in one line, the rest of the tab stays. */
function Unavailable({ title }: { readonly title: string }) {
  const t = useTranslations('sellers.overview');
  return (
    <Card title={title}>
      <p className="text-fg-muted">{t('unavailable')}</p>
    </Card>
  );
}

/** "Needs attention": the open things, each with one button; "Nothing needs attention" when none. */
export function AttentionPanel({
  items,
  complete,
}: {
  readonly items: readonly AttentionItem[];
  /** Every check was read. "Nothing needs attention" is only true then; otherwise an empty card hides. */
  readonly complete: boolean;
}) {
  const t = useTranslations('sellers.overview.attention');
  if (items.length === 0 && !complete) return null;
  return (
    <Card title={items.length === 0 ? t('title') : t('title-count', { count: items.length })}>
      {items.length === 0 ? (
        <p className="text-fg-secondary">{t('none')}</p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="flex min-w-0 flex-col">
                <span className="font-medium text-fg">
                  {t(`${item.id}.title`, { count: item.count ?? 0 })}
                </span>
                <span className="text-sm text-fg-muted">{t(`${item.id}.body`)}</span>
              </div>
              <a
                href={item.href}
                className={`rounded-md border border-line-control px-3 py-1.5 text-sm font-medium text-fg hover:bg-subtle focus-visible:outline-2 focus-visible:outline-focus`}
              >
                {t(`${item.id}.action`)}
              </a>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** The score as a ring; "New" or "No data" in words when there is no number. */
function Ring({
  score,
  band,
  label,
}: {
  score: number | null;
  band: HealthBand | null;
  label: string;
}) {
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const filled = score === null ? 0 : (Math.max(0, Math.min(100, score)) / 100) * circumference;
  return (
    <div className="relative size-28 shrink-0" role="img" aria-label={label}>
      <svg viewBox="0 0 100 100" className="size-full -rotate-90" aria-hidden="true">
        <circle cx="50" cy="50" r={radius} fill="none" strokeWidth="9" className="stroke-muted" />
        {score === null || band === null ? null : (
          <circle
            cx="50"
            cy="50"
            r={radius}
            fill="none"
            strokeWidth="9"
            strokeLinecap="round"
            strokeDasharray={`${filled} ${circumference}`}
            className={`stroke-current ${BAND_STROKE[band]}`}
          />
        )}
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-2xl font-semibold text-fg">
        {score ?? '–'}
      </span>
    </div>
  );
}

/** Seller health: ring, 30-day trend with the at-risk line, and one bar for each measure. */
export function HealthPanel({ health }: { readonly health: SellerHealthRead | null }) {
  const t = useTranslations('sellers.health');
  const o = useTranslations('sellers.overview.health');
  const instant = useInstant();
  if (health === null) return <Unavailable title={t('title')} />;
  const card = health.current;
  if (card === null) {
    return (
      <Card title={t('title')}>
        <p className="text-fg-secondary">{t('none')}</p>
      </Card>
    );
  }
  const trend = trendPoints(health.trend);
  const scored = card.kind === 'scored' && card.score !== null;
  const known = (metric: string) => (HEALTH_METRICS as readonly string[]).includes(metric);
  return (
    <div id="seller-health" className="scroll-mt-4">
      <Card title={t('title')}>
        <div className="flex flex-wrap items-center gap-5">
          <Ring
            score={scored ? card.score : null}
            band={scored ? card.band : null}
            label={scored ? `${card.score}` : t(card.kind === 'new' ? 'new' : 'no-data')}
          />
          <div className="flex min-w-0 flex-col gap-1">
            {scored && card.band !== null ? (
              <span className="self-start">
                <Badge tone={BAND_TONE[card.band]}>{t(`band.${card.band}`)}</Badge>
              </span>
            ) : (
              <span className="self-start">
                <Badge tone="neutral">{t(card.kind === 'new' ? 'new' : 'no-data')}</Badge>
              </span>
            )}
            <span className="text-sm text-fg-muted">
              {o('scored', { orders: card.orders, when: instant(card.computedAt) })}
            </span>
            {scored && card.lowestMetric !== null && known(card.lowestMetric) ? (
              <span className="text-sm text-fg-secondary">
                {t('lowest', { metric: t(`metric.${card.lowestMetric as 'late-ready'}`) })}
              </span>
            ) : null}
          </div>
        </div>
        {trend === null ? (
          <p className="text-sm text-fg-muted">{t('trend.too-short')}</p>
        ) : (
          <figure className="flex flex-col gap-1">
            <figcaption className="text-sm text-fg-muted">{o('trend', { days: 30 })}</figcaption>
            <svg
              viewBox="0 0 300 80"
              className="h-20 w-full text-chart-series"
              aria-hidden="true"
              preserveAspectRatio="none"
            >
              <line
                x1="0"
                x2="300"
                y1={trend.threshold}
                y2={trend.threshold}
                strokeDasharray="4 4"
                strokeWidth="1"
                className="stroke-chart-axis"
              />
              <polyline
                points={trend.line}
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            <span className="text-sm text-fg-muted">
              {o('threshold', { score: HEALTHY_FROM })} ·{' '}
              {t('trend.summary', {
                first: trend.first,
                last: trend.last,
                days: Math.min(30, health.trend.length),
              })}
            </span>
          </figure>
        )}
        <ul className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
          {card.metrics
            .filter((row) => known(row.metric))
            .map((row) => (
              <li key={row.metric} className="flex flex-col gap-1">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="text-fg">{t(`metric.${row.metric as 'late-ready'}`)}</span>
                  <span className="text-fg-muted">
                    {row.kind === 'scored' && row.score !== undefined ? row.score : t('no-data')}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-muted" aria-hidden="true">
                  {row.kind === 'scored' && row.score !== undefined && row.band != null ? (
                    <div
                      className={`h-2 rounded-full ${BAND_BAR[row.band]}`}
                      style={{ width: `${Math.max(2, Math.min(100, row.score))}%` }}
                    />
                  ) : null}
                </div>
              </li>
            ))}
        </ul>
        <p className="text-sm text-fg-muted">{t('informs')}</p>
      </Card>
    </div>
  );
}

function Tile({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-line bg-surface p-4">
      <span className="text-sm text-fg-muted">{label}</span>
      <span className="text-xl font-semibold text-fg [overflow-wrap:anywhere]">{value}</span>
      {hint === undefined ? null : <span className="text-sm text-fg-muted">{hint}</span>}
    </div>
  );
}

/**
 * Up to four tiles: sales and commission to date, the payout days, and the payout holds that are
 * open. A tile whose data the role may not read, or could not be read, is left out; the row hides
 * when none is left.
 */
export function MoneyTiles({
  data,
  sellerId,
}: {
  readonly data: OverviewData;
  readonly sellerId: string;
}) {
  const t = useTranslations('sellers.overview.money');
  const locale = useLocale();
  const money = data.money;
  const payoutWords = usePayoutWords(data.terms?.currency ?? '');
  /** A payout term in words: the seller's own value, else the general one. */
  const termText = (setting: PayoutSettingCode) => {
    const term = data.terms?.settings.find((row) => row.setting === setting);
    return term === undefined ? undefined : payoutWords(setting, term.own ?? term.market);
  };
  const payoutDays = termText('payout-days');
  const tiles: ReactNode[] = [];
  if (money !== null) {
    tiles.push(
      <Tile
        key="sales"
        label={t('sales')}
        value={formatMoney({ amount: money.sales, currency: money.currency }, locale)}
      />,
      <Tile
        key="commission"
        label={t('commission')}
        value={formatMoney({ amount: money.commission, currency: money.currency }, locale)}
      />,
    );
  }
  if (payoutDays !== undefined) {
    tiles.push(
      <Tile
        key="days"
        label={t('payout-days')}
        value={payoutDays}
        hint={termText('payout-time')}
      />,
    );
  }
  if (data.activeHolds !== null) {
    tiles.push(
      <Tile
        key="holds"
        label={t('holds')}
        value={
          data.activeHolds === 0 ? (
            t('holds-none')
          ) : (
            <a className={link} href={`/sellers/${sellerId}?tab=money`}>
              {data.activeHolds}
            </a>
          )
        }
      />,
    );
  }
  if (tiles.length === 0) return null;
  return (
    <section aria-label={t('label')} className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      {tiles}
    </section>
  );
}

/** Who this seller is: avatar, store, plan and switches, owner (masked), area, join date, rate. */
export function IdentityCard({
  progress,
  data,
  storeUrl,
  zoneLocale,
}: {
  readonly progress: SellerProgress | null;
  readonly data: OverviewData;
  readonly storeUrl: string | null;
  readonly zoneLocale?: string;
}) {
  const t = useTranslations('sellers.overview.identity');
  const locale = useLocale();
  if (progress === null) return <Unavailable title={t('title')} />;
  const name = progress.storeName ?? t('unnamed');
  const chip = (on: boolean | null, key: 'ai' | 'blog') =>
    on === null ? null : (
      <Badge tone={on ? 'success' : 'neutral'}>{t(`${key}-${on ? 'on' : 'off'}`)}</Badge>
    );
  const rows: [string, ReactNode][] = [
    [
      t('owner'),
      progress.owner === null ? (
        <span className="text-fg-muted">{t('no-owner')}</span>
      ) : (
        <span className="flex flex-col">
          <span>
            <bdi>{progress.owner.displayName ?? t('owner-unnamed')}</bdi>
          </span>
          <span className="text-fg-muted">
            <bdi>{progress.owner.email}</bdi>
          </span>
        </span>
      ),
    ],
    [t('area'), progress.serviceAreaName ?? '–'],
    [
      t('joined'),
      dateFormat(zoneLocale ?? locale, {
        dateStyle: 'medium',
        timeZone: 'UTC',
      }).format(new Date(progress.createdAt)),
    ],
    ...(data.rate === null
      ? []
      : ([
          [
            t('commission'),
            data.rate.source === 'seller'
              ? t('commission-own', {
                  rate: percentOfBps(data.rate.rateBps, locale),
                  market: percentOfBps(data.rate.marketRateBps, locale),
                })
              : t('commission-default', { rate: percentOfBps(data.rate.rateBps, locale) }),
          ],
        ] as [string, ReactNode][])),
  ];
  return (
    <Card>
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="flex size-12 shrink-0 items-center justify-center rounded-full bg-selected text-lg font-semibold text-fg"
        >
          {initialsOf(name)}
        </span>
        <div className="flex min-w-0 flex-col">
          <span className="font-semibold text-fg [overflow-wrap:anywhere]">
            <bdi>{name}</bdi>
          </span>
          {storeUrl === null ? null : (
            <a
              className={`${link} text-sm [overflow-wrap:anywhere]`}
              href={storeUrl}
              target="_blank"
              rel="noopener"
            >
              {storeUrl.replace(/^https?:\/\//, '')}
            </a>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {data.plan === null ? null : <Badge tone="info">{t('plan', { plan: data.plan })}</Badge>}
        {data.trusted === null ? null : (
          <Badge tone={data.trusted ? 'success' : 'neutral'}>
            {t(data.trusted ? 'trusted' : 'not-trusted')}
          </Badge>
        )}
        {chip(data.aiOn, 'ai')}
        {chip(data.blogOn, 'blog')}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-fg-muted">{label}</dt>
            <dd className="min-w-0 text-fg [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/** The rated-order rating, only once the Market minimum is met; the count alone before that. */
export function RatingCard({ data }: { readonly data: OverviewData }) {
  const t = useTranslations('sellers.overview.rating');
  const rating = data.rating;
  if (rating === null) return null;
  const average =
    rating.meetsMinimum && rating.averageTimes100 !== null ? rating.averageTimes100 / 100 : null;
  return (
    <Card title={t('title')}>
      {average === null ? (
        <p className="text-fg-secondary">
          {t('not-enough', { count: rating.count, minimum: rating.minimumCount })}
        </p>
      ) : (
        <>
          <p className="text-2xl font-semibold text-fg">{average.toFixed(1)} ★</p>
          <p className="text-sm text-fg-muted">{t('rated-orders', { count: rating.count })}</p>
        </>
      )}
    </Card>
  );
}

export interface GoToLink {
  readonly id: string;
  readonly href: string;
  readonly count: number | null;
}

/** Links to the lists that already filter by this seller; a count only where one is cheap to read. */
export function GoToList({ links }: { readonly links: readonly GoToLink[] }) {
  const t = useTranslations('sellers.overview.go-to');
  if (links.length === 0) return null;
  return (
    <Card title={t('title')}>
      <ul className="-my-2 divide-y divide-line">
        {links.map((item) => (
          <li key={item.id}>
            <a
              href={item.href}
              className="flex items-center justify-between gap-3 py-2 text-fg hover:text-link focus-visible:outline-2 focus-visible:outline-focus"
            >
              <span>{t(`link.${item.id}`)}</span>
              <span className="flex items-center gap-2 text-fg-muted">
                {item.count === null ? null : <span>{item.count}</span>}
                <span aria-hidden="true">›</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </Card>
  );
}
