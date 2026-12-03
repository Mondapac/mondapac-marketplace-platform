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
  form = 'left',
}: {
  readonly acceptBy: string;
  /** A list cell or a board card: the overdue text is one word (the order page explains it). */
  readonly compact?: boolean;
  /** `within`: the whole sentence for the order page's strip ("Answer within 23 min"). */
  readonly form?: 'left' | 'within';
}) {
  const t = useTranslations('orders.accept.deadline');
  const now = useNow();
  const left = deadlineLeft(acceptBy, now);
  if (left === null) return null;
  const k = form === 'within' ? 'within-' : '';
  const text =
    left.kind === 'overdue'
      ? t(form === 'within' || compact ? 'overdue-short' : 'overdue')
      : left.kind === 'soon'
        ? t(`${k}soon`)
        : left.hours > 0
          ? t(`${k}hours`, { hours: left.hours, minutes: left.minutes })
          : t(`${k}minutes`, { minutes: left.minutes });
  return (
    <span className={isUrgent(left) ? 'font-medium text-critical-fg' : 'font-medium'}>{text}</span>
  );
}
