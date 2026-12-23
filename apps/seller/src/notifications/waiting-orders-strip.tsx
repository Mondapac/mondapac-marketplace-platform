'use client';

import {
  AlertStrip,
  Button,
  LinkButton,
  ORDER_RING,
  ShellAlert,
  useTitleAlert,
  type OrderRingView,
} from '@mondapac/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import type { MouseEvent } from 'react';
import { useNow } from '../orders/accept-countdown.tsx';
import { deadlineLeft } from '../orders/acceptance.ts';

const ORDERS_PAGE = '/orders';
const WAITING_TAB = `${ORDERS_PAGE}?tab=awaiting-acceptance`;

/**
 * The strip under the top bar while orders wait for the seller's answer, on every page (panel sound,
 * phase 1): how many, until when, and the silence of this device. The browser tab's title says it
 * too. A screen reader hears the number of orders when it changes, not each ring or minute.
 */
export function WaitingOrdersStrip({ orders }: { readonly orders: OrderRingView }) {
  const t = useTranslations('notifications.orders-waiting');
  const { waiting: count } = orders;
  useTitleAlert(count === 0 ? null : t('tab-title', { count }));
  return count === 0 ? null : <Strip orders={orders} />;
}

function Strip({ orders }: { readonly orders: OrderRingView }) {
  const t = useTranslations('notifications.orders-waiting');
  const format = useFormatter();
  const router = useRouter();
  const now = useNow();
  const { waiting: count, nearestAcceptBy, silencedUntil } = orders;

  function countdown(): string | null {
    if (nearestAcceptBy === null) return null;
    const left = deadlineLeft(new Date(nearestAcceptBy).toISOString(), now);
    if (left === null || left.kind === 'overdue') return null;
    if (left.kind === 'soon') return t('within-soon', { count });
    const { hours, minutes } = left;
    return hours > 0
      ? t('within-hours', { count, hours, minutes })
      : t('within-minutes', { count, minutes });
  }

  function view(event: MouseEvent<HTMLAnchorElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    // The orders page itself keeps the tab it is on, so there the link loads the page again. From
    // any other page it opens without a load: a loaded page may not play sound before a click.
    if (window.location.pathname === ORDERS_PAGE) return;
    event.preventDefault();
    router.push(WAITING_TAB);
  }

  const silenced = orders.repeats && silencedUntil !== null;
  const until = silenced
    ? t('silenced', {
        time: format.dateTime(new Date(silencedUntil), { hour: 'numeric', minute: '2-digit' }),
      })
    : null;
  return (
    <ShellAlert>
      <AlertStrip
        tone="info"
        icon="bell"
        title={t('title', { count })}
        body={[countdown(), until].filter((text) => text !== null).join(' ')}
        quietBody
        action={
          <div className="flex w-full gap-2 *:flex-auto sm:w-auto">
            {orders.repeats ? (
              <Button variant="secondary" onClick={silenced ? orders.endSilence : orders.silence}>
                {silenced
                  ? t('end-silence')
                  : t('silence', { minutes: ORDER_RING.silenceMilliseconds / 60_000 })}
              </Button>
            ) : null}
            <LinkButton href={WAITING_TAB} onClick={view}>
              {t('view')}
            </LinkButton>
          </div>
        }
      />
    </ShellAlert>
  );
}
