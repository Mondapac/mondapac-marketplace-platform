'use client';

import { Banner, Card, DataList, LoadError, SkeletonRows } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { CostState } from '../referrals/use-cost-check.ts';
import { formatMinor } from '../wallet/money.ts';
import type { SellerCostCheck } from './types.ts';

/** The most one referral can cost in one line. */
export function useCostTotal(): (check: SellerCostCheck) => string {
  const t = useTranslations('seller-referral.cost');
  const locale = useLocale();
  return ({ totalMinor, currency }) =>
    totalMinor === null
      ? t('total-open')
      : t('total', { amount: formatMinor(totalMinor, currency, locale) });
}

/** What the terms may cost more than we want; none of these stops a publication. */
export function CostWarnings({ check }: { readonly check: SellerCostCheck }) {
  const t = useTranslations('seller-referral.cost');
  return check.findings.map((finding) => (
    <Banner key={finding} tone="attention">
      {t(`finding.${finding}`)}
    </Banner>
  ));
}

/** What one shop referral can cost at most, next to what the goal's sales leave us (plan R17). */
export function SellerCostCard({
  state,
  onRetry,
}: {
  readonly state: CostState<SellerCostCheck>;
  readonly onRetry: () => void;
}) {
  const t = useTranslations('seller-referral.cost');
  const tl = useTranslations('load');
  const locale = useLocale();
  const total = useCostTotal();
  const check = state.kind === 'ready' ? state.check : null;
  const left = check?.leftMinor ?? null;
  return (
    <Card title={t('title')}>
      <div className="flex flex-col gap-3">
        {/* Read out after a change: the total only, not every line. */}
        <p role="status" className="sr-only">
          {check === null ? '' : total(check)}
        </p>
        {state.kind === 'loading' ? (
          <SkeletonRows label={t('loading')} rows={3} />
        ) : state.kind === 'failed' ? (
          <LoadError message={t('failed')} retryLabel={tl('retry')} onRetry={onRetry} />
        ) : check === null ? (
          <p className="text-fg-muted">{t('none')}</p>
        ) : (
          <>
            <p className="font-medium">{total(check)}</p>
            {check.lines.length === 0 ? null : (
              <DataList
                variant="totals"
                missing=""
                rows={check.lines.map(({ part, mostMinor }) => ({
                  label: t(`part.${part}`),
                  value:
                    mostMinor === null
                      ? t('no-limit')
                      : formatMinor(mostMinor, check.currency, locale),
                }))}
              />
            )}
            <p>
              {left === null
                ? t('left-unknown')
                : left.startsWith('-') || left === '0'
                  ? t('left-nothing')
                  : t('left', { amount: formatMinor(left, check.currency, locale) })}
            </p>
            <CostWarnings check={check} />
          </>
        )}
        <p className="text-sm text-fg-muted">{t('left-out')}</p>
      </div>
    </Card>
  );
}
