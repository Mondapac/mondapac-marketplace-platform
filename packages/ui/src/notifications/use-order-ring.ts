'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { deviceSound, exclusive, readStored, writeStored } from './device-sound.ts';
import type { RingGroup } from './notices.ts';
import {
  orderRingStateOf,
  stepOrderRing,
  type OrderRing,
  type OrderRingState,
  type WaitingOrders,
} from './order-ring.ts';
import type { FeedNotice, NoticeCall, NoticeFeed } from './use-notice-feed.ts';

/** The server's answer (`GET ordering/seller/orders/waiting`). */
export interface WaitingOrdersAnswer {
  readonly acceptance: 'manual' | 'automatic';
  readonly waiting: number;
  readonly repeating: number;
  readonly nearestAcceptBy: string | null;
  readonly remindFrom: string | null;
  readonly newestPaidAt: string | null;
  readonly now: string;
}

export interface OrderRingOptions {
  readonly feed: Pick<NoticeFeed<FeedNotice>, 'onPoll' | 'ring' | 'sound' | 'checkNow'>;
  readonly call: NoticeCall;
  /** The route of the waiting orders. */
  readonly path: string;
  /** Whether the member may see orders; without it nothing is asked. */
  readonly enabled: boolean;
  /** The bell's `storageName`: `<name>.orders` keeps what this device rang for. */
  readonly storageName: string;
  /** The bell's `rings`, and the switch in them that turns this ring on and off. */
  readonly rings: readonly RingGroup[];
  readonly group: string;
}

export interface OrderRingView {
  /** Orders waiting for an answer; 0 while unknown. */
  readonly waiting: number;
  /** The soonest answer deadline, on this device's clock. */
  readonly nearestAcceptBy: number | null;
  /** Whether this device rings again and again now, or would without its silence. */
  readonly repeats: boolean;
  readonly silencedUntil: number | null;
  /** How long one press of its Silence lasts. */
  readonly silenceMinutes: number;
  readonly silence: () => void;
  readonly endSilence: () => void;
  /** Whether the notices of new orders stay quiet, because this ring speaks for them. A constant function. */
  readonly speaks: () => boolean;
}

interface Known extends WaitingOrders {
  readonly manual: boolean;
  readonly nearestAcceptBy: number | null;
  /** When the answer came, on this device's clock. */
  readonly heardAt: number;
}

/** An answer older than this is no longer trusted: the "no connection" strip has taken over. */
const STALE_AFTER_MILLISECONDS = 150_000;
/** How long after a deadline to ask again: the server then leaves the order out. */
const AFTER_DEADLINE_MILLISECONDS = 1_000;

/** Puts the answer's instants on this device's clock, which may be wrong by any amount. */
function known(answer: WaitingOrdersAnswer, heardAt: number): Known {
  const shift = heardAt - Date.parse(answer.now);
  const local = (instant: string | null) => (instant === null ? null : Date.parse(instant) + shift);
  return {
    manual: answer.acceptance === 'manual',
    waiting: answer.waiting,
    repeating: answer.repeating,
    nearestAcceptBy: local(answer.nearestAcceptBy),
    remindFrom: local(answer.remindFrom),
    newest: answer.newestPaidAt === null ? null : Date.parse(answer.newestPaidAt),
    heardAt,
  };
}

/**
 * Rings until every order is accepted or rejected (panel sound, phase 1). It asks which orders wait
 * with each poll of the bell, and keeps the rhythm between two polls by itself. The panel's tabs
 * share one run of rings (local storage, under the bell's Web Lock), so only one of them rings; a
 * silence holds for all of them and for no other device. While the orders cannot be read, the
 * bell's own notices ring instead.
 */
export function useOrderRing(options: OrderRingOptions): OrderRingView {
  const { feed, path, enabled, storageName, rings, group } = options;
  const { onPoll, ring } = feed;
  const soundOn = feed.sound.groups.some((one) => one.id === group && one.on);
  const { repeat, silenceMinutes } = feed.sound.defaults;
  const latest = useRef(options);
  latest.current = options;
  const key = `${storageName}.orders`;
  const [orders, setOrders] = useState<Known | null>(null);
  const [silencedUntil, setSilencedUntil] = useState<number | null>(null);
  const current = useRef<Known | null>(null);
  const beatRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    if (!enabled) return undefined;
    let stopped = false;
    let request = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** The deadline after which the orders were asked for: once each. */
    let askedAfter: number | null = null;

    function learn(next: Known | null) {
      current.current = next;
      setOrders(next);
    }

    /** Rings if a ring is due, and sets the timer for whatever comes next. */
    async function beat() {
      clearTimeout(timer);
      const latestOrders = current.current;
      if (latestOrders === null || stopped) return;
      if (Date.now() - latestOrders.heardAt > STALE_AFTER_MILLISECONDS) {
        learn(null);
        return;
      }
      const device = deviceSound(storageName, rings);
      let state: OrderRingState = orderRingStateOf(readStored(key));
      let due: OrderRing | null = null;
      if (latestOrders.manual && device.on.has(group)) {
        await exclusive(`${storageName}.sound`, () => {
          const stored = readStored(key);
          const step = stepOrderRing(
            orderRingStateOf(stored),
            latestOrders,
            Date.now(),
            device.defaults,
          );
          state = step.state;
          due = step.ring;
          const next = JSON.stringify(state);
          if (next !== stored) writeStored(key, next);
        });
        if (stopped) return;
      }
      setSilencedUntil(state.silencedUntil);
      const { nearestAcceptBy, heardAt } = latestOrders;
      const now = Date.now();
      const passes =
        nearestAcceptBy !== null && nearestAcceptBy !== askedAfter
          ? nearestAcceptBy + AFTER_DEADLINE_MILLISECONDS
          : null;
      if (passes !== null && passes <= now) {
        askedAfter = nearestAcceptBy;
        latest.current.feed.checkNow();
      }
      const next = [
        device.on.has(group) && latestOrders.manual ? state.at : null,
        passes !== null && passes > now ? passes : null,
        heardAt + STALE_AFTER_MILLISECONDS + 1,
      ].filter((one): one is number => one !== null);
      clearTimeout(timer);
      timer = setTimeout(() => void beat(), Math.max(0, Math.min(...next) - now));
      if (due !== null) {
        const { reminder, share } = due as OrderRing;
        await ring(reminder ? 'reminder' : device.tone, share);
      }
    }
    beatRef.current = beat;

    async function ask() {
      const mine = ++request;
      const result = await latest.current.call<WaitingOrdersAnswer>('GET', path);
      // An answer overtaken by a later question may still hold an order that was just accepted.
      if (stopped || mine !== request) return;
      if (result.ok) learn(known(result.body, Date.now()));
      else if (result.failure.status === 401 || result.failure.status === 403) learn(null);
      await beat();
    }

    function onStorage(event: StorageEvent) {
      // Another tab rang, or was silenced.
      if (event.key === key) void beat();
    }
    window.addEventListener('storage', onStorage);
    const forget = onPoll(ask);
    return () => {
      stopped = true;
      clearTimeout(timer);
      forget();
      window.removeEventListener('storage', onStorage);
      learn(null);
    };
  }, [enabled, group, key, onPoll, path, ring, rings, storageName]);

  // Turned on while an order waits: it rings at once. So it does when it begins to repeat.
  useEffect(() => void beatRef.current(), [soundOn, repeat]);

  const speaks = useCallback(() => current.current?.manual === true, []);

  /** Under the ring's lock, so a tab that rings at this moment does not write over it. */
  async function silenceUntil(until: number | null) {
    await exclusive(`${storageName}.sound`, () => {
      const state = orderRingStateOf(readStored(key));
      writeStored(key, JSON.stringify({ ...state, silencedUntil: until, at: until ?? Date.now() }));
    });
    await beatRef.current();
  }

  return {
    waiting: orders?.waiting ?? 0,
    nearestAcceptBy: orders?.nearestAcceptBy ?? null,
    repeats: soundOn && repeat && orders?.manual === true && orders.repeating > 0,
    silencedUntil,
    silenceMinutes,
    silence: () => void silenceUntil(Date.now() + silenceMinutes * 60_000),
    endSilence: () => void silenceUntil(null),
    speaks,
  };
}
