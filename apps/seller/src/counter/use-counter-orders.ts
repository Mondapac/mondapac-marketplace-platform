'use client';

import { OFFLINE_AFTER_MILLISECONDS, type FeedNotice, type NoticeFeed } from '@mondapac/ui';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import type { CounterAnswer, CounterOrder } from './types.ts';

/**
 * Whether the screen hears of new orders. `retrying`: the last question had no answer, which most
 * often passes by itself; `offline`: none came for two minutes. In the last four the ring cannot be
 * relied on, and the whole screen says so.
 */
export type CounterConnection =
  'loading' | 'ok' | 'retrying' | 'offline' | 'signed-out' | 'no-access' | 'off';

export interface CounterOrders {
  readonly connection: CounterConnection;
  /** Whether sellers accept by hand; otherwise no order waits. */
  readonly manual: boolean;
  /** All waiting orders, also those past the first 50. */
  readonly waiting: number;
  /** The nearest deadline first, their deadlines on this device's clock. */
  readonly orders: readonly CounterOrder[];
  /** Takes an order answered here off the screen at once. */
  readonly answered: (sellerOrderId: string) => void;
}

interface Heard {
  readonly manual: boolean;
  readonly waiting: number;
  readonly orders: readonly CounterOrder[];
}

const NOTHING: Heard = { manual: true, waiting: 0, orders: [] };

/** Puts the deadlines on this device's clock, which may be wrong by any amount. */
function heardOf(answer: CounterAnswer): Heard {
  const shift = Date.now() - Date.parse(answer.now);
  return {
    manual: answer.acceptance === 'manual',
    waiting: answer.waiting,
    orders: answer.orders.map((order) => ({
      ...order,
      acceptBy:
        order.acceptBy === null ? null : new Date(Date.parse(order.acceptBy) + shift).toISOString(),
    })),
  };
}

/**
 * The orders of the Counter screen, read with every poll of the bell's feed, so that the cards and
 * the ring follow each other. The connection is this list's own: the feed reports none while the
 * device's sound is off.
 */
export function useCounterOrders(onPoll: NoticeFeed<FeedNotice>['onPoll']): CounterOrders {
  const [connection, setConnection] = useState<CounterConnection>('loading');
  const [heard, setHeard] = useState<Heard>(NOTHING);
  // An answer already under way when an order is accepted here still lists it.
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    let stopped = false;
    let request = 0;
    let silence: ReturnType<typeof setTimeout> | undefined;
    const heardFromServer = () => {
      clearTimeout(silence);
      silence = undefined;
    };

    async function ask() {
      const mine = ++request;
      // From the first unanswered question: a failed answer and one that never comes are alike.
      silence ??= setTimeout(() => {
        if (!stopped) setConnection('offline');
      }, OFFLINE_AFTER_MILLISECONDS);
      const result = await callApi<CounterAnswer>('GET', 'ordering/seller/orders/counter');
      if (stopped || mine !== request) return;
      if (result.ok) {
        heardFromServer();
        setHeard(heardOf(result.body));
        setConnection('ok');
        return;
      }
      const { status, code } = result.failure;
      const ended =
        status === 401
          ? 'signed-out'
          : status === 403
            ? 'no-access'
            : code === 'ordering.counter-screen-off'
              ? 'off'
              : null;
      if (ended === null) {
        setConnection((before) => (before === 'offline' ? before : 'retrying'));
        return;
      }
      heardFromServer();
      setHeard(NOTHING);
      setConnection(ended);
    }

    const forget = onPoll(ask);
    return () => {
      stopped = true;
      clearTimeout(silence);
      forget();
    };
  }, [onPoll]);

  const answered = useCallback(
    (sellerOrderId: string) => setDone((before) => new Set([...before, sellerOrderId])),
    [],
  );
  const orders = heard.orders.filter((order) => !done.has(order.sellerOrderId));
  return {
    connection,
    manual: heard.manual,
    waiting: heard.waiting - (heard.orders.length - orders.length),
    orders,
    answered,
  };
}
