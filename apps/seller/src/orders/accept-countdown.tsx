'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { deadlineLeft, isUrgent } from './acceptance.ts';

/** The panel's clock: the epoch milliseconds, read again every `everyMs` while mounted. */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

/**
 * The time left to answer an order, as text ("23 min left", "1 h 5 min left", "Overdue"). It
 * changes at most every 30 seconds and is not a live region, so a screen reader is not interrupted.
 */
export function AcceptCountdown({
  acceptBy,
  compact = false,
}: {
  readonly acceptBy: string;
  /** A list cell or a board card: the overdue text is one word (the order page explains it). */
  readonly compact?: boolean;
}) {
  const t = useTranslations('orders.accept.deadline');
  const now = useNow();
  const left = deadlineLeft(acceptBy, now);
  if (left === null) return null;
  const text =
    left.kind === 'overdue'
      ? t(compact ? 'overdue-short' : 'overdue')
      : left.kind === 'soon'
        ? t('soon')
        : left.hours > 0
          ? t('hours', { hours: left.hours, minutes: left.minutes })
          : t('minutes', { minutes: left.minutes });
  return (
    <span className={isUrgent(left) ? 'font-medium text-critical-fg' : 'font-medium'}>{text}</span>
  );
}
