'use client';

import { Banner, Card, DataList, LoadError, SkeletonRows } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { formatMinor } from '../wallet/money.ts';
import type { CostState } from './use-cost-check.ts';

/** What one rewarded friend can cost at most, and how many orders pay it back (plan R17). */
export function CostCheckCard({
  state,
  currency,
  onRetry,
}: {
  readonly state: CostState;
  readonly currency: string;
  readonly onRetry: () => void;
}) {
  const t = useTranslations('buyer-referral.cost');
  const tl = useTranslations('load');
  const locale = useLocale();
  const money = (minor: string) => formatMinor(minor, currency, locale);
  const check = state.kind === 'ready' ? state.check : null;
  const cost = check?.cost ?? null;
  return (
    <Card title={t('title')}>
      <div className="flex flex-col gap-3">
        {/* Read out after a change: the total only, not every line. */}
        <p role="status" className="sr-only">
          {cost === null ? '' : t('total', { amount: money(cost.totalMinor) })}
        </p>
        {state.kind === 'loading' ? (
          <SkeletonRows label={t('loading')} rows={3} />
        ) : state.kind === 'failed' ? (
          <LoadError message={t('failed')} retryLabel={tl('retry')} onRetry={onRetry} />
        ) : cost === null ? (
          <p className="text-fg-muted">{t('none')}</p>
        ) : (
          <>
            <p className="font-medium">{t('total', { amount: money(cost.totalMinor) })}</p>
            <DataList
              variant="totals"
              missing=""
              rows={cost.lines.map(({ kind, amountMinor }) => ({
                label: t(`kind.${kind}`),
                value: money(amountMinor),
              }))}
            />
            {cost.payback === null ? null : (
              <p>
                {t('payback', {
                  count: cost.payback.orders,
                  order: money(cost.payback.orderMinor),
                  kept: money(cost.payback.keptMinor),
                })}
              </p>
            )}
            <p>{t('month', { count: cost.friendsAMonth })}</p>
          </>
        )}
        {(check?.couponEndsSoon ?? []).map((side) => (
          <Banner key={side} tone="attention">
            {t(`ends-soon.${side}`)}
          </Banner>
        ))}
      </div>
    </Card>
  );
}
