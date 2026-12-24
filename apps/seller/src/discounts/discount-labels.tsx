'use client';

import { Badge, type BadgeTone } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { formatMinor } from '../price/money.ts';
import { numberFormat } from '../shared/intl.ts';
import type { BudgetUse, DiscountStatus, PausedBy } from './types.ts';

const STATUS_TONE: Readonly<Record<DiscountStatus, BadgeTone>> = {
  ACTIVE: 'success',
  SCHEDULED: 'info',
  PAUSED: 'neutral',
  PENDING_APPROVAL: 'attention',
  REJECTED: 'critical',
  ENDED: 'neutral',
  BUDGET_USED_UP: 'attention',
};

/** The state of a discount, and who paused it when that was Mondapac. */
export function DiscountStatusBadge({
  status,
  pausedBy,
}: {
  readonly status: DiscountStatus;
  readonly pausedBy: PausedBy | null;
}) {
  const t = useTranslations('discounts');
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone={STATUS_TONE[status]}>{t(`status.${status}`)}</Badge>
      {status === 'PAUSED' && pausedBy === 'ADMIN' ? (
        <span className="text-sm text-fg-muted">{t('paused-by-admin')}</span>
      ) : null}
    </span>
  );
}

const BAR: Readonly<Record<BudgetUse['level'], string>> = {
  ok: 'bg-accent',
  warning: 'bg-attention-fg',
  'used-up': 'bg-critical-fg',
};

/**
 * How much of a budget is used: the amounts, the percent and a bar. From the warning level the bar
 * changes colour and the text says so, so the colour is never the only sign.
 */
export function BudgetBar({
  name,
  currency,
  budgetMinor,
  spentMinor,
  use,
}: {
  readonly name: string;
  readonly currency: string;
  readonly budgetMinor: string;
  readonly spentMinor: string;
  readonly use: BudgetUse;
}) {
  const t = useTranslations('discounts');
  const locale = useLocale();
  const percent = numberFormat(locale, { style: 'percent' }).format(use.percent / 100);
  return (
    <span className="flex min-w-0 flex-col gap-1">
      <span className="tabular-nums">
        {t('budget.used-of', {
          spent: formatMinor(spentMinor, currency, locale),
          budget: formatMinor(budgetMinor, currency, locale),
        })}
      </span>
      <span
        role="progressbar"
        aria-label={t('budget.bar', { name })}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={use.percent}
        aria-valuetext={t(`budget.level.${use.level}`, { percent })}
        className="block h-2 w-full overflow-hidden rounded-full bg-muted"
      >
        <span className={`block h-full ${BAR[use.level]}`} style={{ width: `${use.percent}%` }} />
      </span>
      <span
        className={`text-sm tabular-nums ${use.level === 'ok' ? 'text-fg-muted' : 'font-medium text-fg'}`}
      >
        {t(`budget.level.${use.level}`, { percent })}
      </span>
    </span>
  );
}
