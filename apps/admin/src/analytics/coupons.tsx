import { ChartEmpty, DashboardCard, StatDelta, formatCount } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { COUPONS_HREF } from '../coupons/types.ts';
import { guardDelta, kpiMoney } from '../dashboard/kpi-format.ts';
import {
  CardSkeleton,
  Slot,
  part,
  useDelta,
  useRange,
  type CardProps,
} from '../dashboard/kpi-parts.tsx';
import { FIGURE, Hint, MUTED, Tile, failedCard } from '../dashboard/kpi-phase2.tsx';
import type { CouponsKpis, KpiMoney } from '../dashboard/kpi-types.ts';
import { MIN_ORDERS } from '../dashboard/kpis.tsx';
import { CouponsBar } from './coupons-bar.tsx';

type Available = Extract<CouponsKpis, { status: 'available' }>;

/** 1 to 4: too few to show. None at all is a plain fact. */
const tooFew = (count: number): boolean => count > 0 && count < MIN_ORDERS;

export const SMALL_TITLE = 'm-0 text-xs font-semibold text-fg-secondary';

function UsedOrEnded({ k }: { readonly k: Available }) {
  const t = useTranslations('analytics.marketing');
  // A code anybody may type has no end of its own to compare with, so its uses are not in the bar.
  const used = k.uses - k.publicUses;
  if (used === 0 && k.endedUnused === 0 && k.publicUses > 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <h3 className={SMALL_TITLE}>{t('coupons.bar.title')}</h3>
      {tooFew(used) || tooFew(k.endedUnused) ? (
        <ChartEmpty
          height={72}
          message={t('not-enough')}
          hint={t('coupons.bar.too-few', { minimum: MIN_ORDERS })}
        />
      ) : (
        <CouponsBar used={used} ended={k.endedUnused} />
      )}
      {k.publicUses === 0 ? null : <p className={`m-0 ${MUTED}`}>{t('coupons.bar.no-public')}</p>}
    </div>
  );
}

/** A row of a card's list: what it is on the left, its figure on the right. */
export function FigureRow({
  label,
  about,
  children,
}: {
  readonly label: ReactNode;
  readonly about: string;
  readonly children: ReactNode;
}) {
  return (
    <li className="flex items-start justify-between gap-4 border-t border-line-row py-2 text-sm first:border-t-0 first:pt-0 last:pb-0">
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-fg">{label}</span>
        <span className={MUTED}>{about}</span>
      </span>
      {children}
    </li>
  );
}

/** An amount of a {@link FigureRow}; null is held back, and said in words. */
export function RowAmount({ amount }: { readonly amount: KpiMoney | null }) {
  const t = useTranslations('analytics.marketing');
  const locale = useLocale();
  return amount === null ? (
    <span className="shrink-0 font-medium text-fg-secondary">{t('not-enough')}</span>
  ) : (
    <span className="shrink-0 font-semibold tabular-nums text-fg">{kpiMoney(amount, locale)}</span>
  );
}

function Amounts({ k }: { readonly k: Available }) {
  const t = useTranslations('analytics.marketing.coupons');
  if (k.uses === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <ul className="m-0 flex list-none flex-col p-0">
        <FigureRow label={t('amount.label')} about={t('amount.part')}>
          <RowAmount amount={k.amount} />
        </FigureRow>
        {k.apology === null || k.apology.uses === 0 ? null : (
          <FigureRow label={t('apology.label')} about={t('apology.of', { count: k.apology.uses })}>
            <RowAmount amount={k.apology.amount} />
          </FigureRow>
        )}
      </ul>
      {k.refundsCounted ? null : <p className={`m-0 ${MUTED}`}>{t('refunds-not-counted')}</p>}
    </div>
  );
}

function Now({ k }: { readonly k: Available }) {
  const t = useTranslations('analytics.marketing.coupons.now');
  const locale = useLocale();
  if (k.now === null) return null;
  return (
    <div className="flex flex-col gap-2">
      <h3 className={SMALL_TITLE}>{t('title')}</h3>
      <div className="grid grid-cols-2 gap-3">
        <Tile label={t('ready')}>
          <span className={FIGURE}>{formatCount(k.now.ready, false, locale)}</span>
        </Tile>
        <Tile label={t('ending', { days: k.endsSoonDays })}>
          <span className={FIGURE}>{formatCount(k.now.endingSoon, false, locale)}</span>
        </Tile>
      </div>
    </div>
  );
}

function Used({ k, period }: { readonly k: Available; readonly period: CardProps['period'] }) {
  const t = useTranslations('analytics.marketing');
  const locale = useLocale();
  const delta = useDelta(period);
  if (tooFew(k.uses)) {
    return (
      <div className="flex flex-col gap-1">
        <span className="text-lg font-medium text-fg-secondary">{t('not-enough')}</span>
        <span className={MUTED}>{t('coupons.too-few', { minimum: MIN_ORDERS })}</span>
      </div>
    );
  }
  // More coupons used is a choice, not good or bad: no judgement colour, as for the cost.
  const raw = delta(guardDelta(k.change, k.uses, k.previousUses), 'percent', 'better');
  const change = raw === undefined ? undefined : { ...raw, sentiment: 'neutral' as const };
  const withPublic = k.publicUses > 0 && !tooFew(k.publicUses) && !tooFew(k.uses - k.publicUses);
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm text-fg-secondary">
        <span className="text-2xl font-semibold tabular-nums text-fg">
          {formatCount(k.uses, false, locale)}
        </span>{' '}
        {t('coupons.unit')}
      </span>
      {withPublic ? (
        <span className={MUTED}>{t('coupons.public', { count: k.publicUses })}</span>
      ) : null}
      {change === undefined ? null : <StatDelta {...change} />}
    </div>
  );
}

/**
 * How codes and coupons were used in the period, what they cost and what is ready to use now. No
 * card at all while coupons are off and left nothing to tell (`off`).
 */
export function CouponsCard({
  source,
  allowed,
  period,
  canOpenCoupons,
}: CardProps & { readonly canOpenCoupons: boolean }) {
  const t = useTranslations('analytics.marketing.coupons');
  const range = useRange();
  const frame = { id: 'analytics-coupons', title: t('title') };
  return (
    <Slot source={source} fallback={<CardSkeleton {...frame} height={200} />}>
      {(result) => {
        const coupons = part(result, allowed.discounts, (value) => value.coupons);
        if (coupons.kind === 'hidden') return null;
        if (coupons.kind === 'failed') return failedCard(frame);
        const k = coupons.kpis;
        if (k.status === 'off') return null;
        const scope = range(coupons.value);
        return (
          <DashboardCard
            {...frame}
            {...(scope === null ? {} : { scope })}
            {...(canOpenCoupons ? { action: { href: COUPONS_HREF, label: t('action') } } : {})}
            titleAdornment={<Hint name={frame.title} definition={t('definition')} />}
          >
            <div className="grid gap-x-8 gap-y-4 lg:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-4">
                <Used k={k} period={period} />
                <UsedOrEnded k={k} />
              </div>
              <div className="flex min-w-0 flex-col gap-4">
                <Amounts k={k} />
                <Now k={k} />
              </div>
            </div>
          </DashboardCard>
        );
      }}
    </Slot>
  );
}
