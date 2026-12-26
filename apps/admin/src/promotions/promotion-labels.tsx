'use client';

import { Badge, weeklyHoursText, type BadgeTone } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { formatDay } from '../catalog/product-form/certificate-types.ts';
import { useWeeklyHoursWords } from './hours-words.ts';
import { numberFormat } from '../shared/intl.ts';
import { formatMinor } from '../wallet/money.ts';
import type { RuleWords } from './promotion-rule.ts';
import type { BudgetUse, PausedBy, PromotionOwner, PromotionStatus } from './types.ts';

const STATUS_TONE: Readonly<Record<PromotionStatus, BadgeTone>> = {
  ACTIVE: 'success',
  SCHEDULED: 'info',
  PAUSED: 'neutral',
  PENDING_APPROVAL: 'attention',
  REJECTED: 'critical',
  ENDED: 'neutral',
  BUDGET_USED_UP: 'attention',
};

/** The state of a promotion and at most one helper: who paused it, or that it runs in test mode. */
export function PromotionStatusBadges({
  status,
  pausedBy,
  testMode,
}: {
  readonly status: PromotionStatus;
  readonly pausedBy: PausedBy | null;
  readonly testMode: boolean;
}) {
  const t = useTranslations('promotions');
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone={STATUS_TONE[status]}>{t(`status.${status}`)}</Badge>
      {status === 'PAUSED' && pausedBy !== null ? (
        <span className="text-sm text-fg-muted">{t(`paused-by.${pausedBy}`)}</span>
      ) : testMode ? (
        <span title={t('test-help')}>
          <Badge tone="neutral">{t('test')}</Badge>
        </span>
      ) : null}
    </span>
  );
}

/** The store that owns a promotion; the short id when its name cannot be read. */
export function useOwnerName(): (seller: PromotionOwner | null) => string {
  const t = useTranslations('promotions');
  return useCallback(
    (seller) =>
      seller === null
        ? t('platform')
        : (seller.storeName ?? t('store-unknown', { id: seller.id.slice(0, 8) })),
    [t],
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
  const t = useTranslations('promotions');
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

/** The words of a rule in the reader's language, with money in the promotion's currency. */
export function useRuleWords(): (currency: string) => RuleWords {
  const t = useTranslations('promotions.rule');
  const locale = useLocale();
  const hoursWords = useWeeklyHoursWords();
  return useCallback(
    (currency) => ({
      locale,
      t: (key, values) => t(key, values),
      money: (minor) => formatMinor(minor, currency, locale),
      percent: (bps) =>
        numberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(bps / 10_000),
      hours: (hours) => weeklyHoursText(hours, locale, hoursWords),
      day: (date) => formatDay(date, locale),
    }),
    [t, locale, hoursWords],
  );
}
