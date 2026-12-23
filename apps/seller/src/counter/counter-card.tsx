'use client';

import { Button, Icon } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { AcceptCountdown } from '../orders/accept-countdown.tsx';
import type { CounterOrder } from './types.ts';

/** One waiting order: what it is, how long is left, and the answer. */
export function CounterCard({
  order,
  accepting,
  busy,
  canAccept,
  canReject,
  onAccept,
  onReject,
}: {
  readonly order: CounterOrder;
  /** This order is being accepted. */
  readonly accepting: boolean;
  /** Another one is: one answer at a time. */
  readonly busy: boolean;
  readonly canAccept: boolean;
  readonly canReject: boolean;
  readonly onAccept: () => void;
  readonly onReject: () => void;
}) {
  const t = useTranslations('counter');
  const method = useTranslations('orders.method');
  const titleId = useId();
  const items = order.lines.reduce((sum, line) => sum + line.quantity, 0);
  return (
    <li
      aria-labelledby={titleId}
      className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4 text-fg"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={titleId} className="text-lg font-semibold">
          {t('order', { id: order.reference })}
        </h2>
        {order.acceptBy === null ? null : (
          <p className="flex items-center gap-1.5 text-lg">
            <Icon name="clock" />
            <AcceptCountdown acceptBy={order.acceptBy} compact />
          </p>
        )}
      </div>
      <p className="text-fg-secondary">
        {t('summary', { method: method(order.deliveryMethod), count: items })}
      </p>
      <ul className="flex flex-1 flex-col gap-1">
        {order.lines.map((line, index) => (
          <li key={index} className="flex gap-2">
            <span className="shrink-0 font-semibold tabular-nums">
              {t('quantity', { count: line.quantity })}
            </span>
            <span className="min-w-0 break-words">
              {line.productName ?? t('unnamed')}
              {line.variantLabel === null ? null : (
                <span className="text-fg-secondary"> {line.variantLabel}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
      {canAccept || canReject ? (
        <div className="flex flex-wrap gap-3 *:flex-1">
          {canReject ? (
            <Button
              variant="destructive"
              disabled={accepting || busy}
              aria-describedby={titleId}
              onClick={onReject}
            >
              {t('reject')}
            </Button>
          ) : null}
          {canAccept ? (
            <Button
              loading={accepting}
              disabled={busy}
              aria-describedby={titleId}
              onClick={onAccept}
            >
              {t('accept')}
            </Button>
          ) : null}
        </div>
      ) : null}
      {canReject ? null : (
        <p className="text-sm text-fg-muted">{t(canAccept ? 'ask-owner' : 'cannot-answer')}</p>
      )}
    </li>
  );
}
