'use client';

import { withReturnTo } from '@mondapac/panel-server/return-to';
import {
  Button,
  Icon,
  LinkButton,
  PageHeader,
  SELLER_POLL_MILLISECONDS,
  toast,
  Toaster,
  useNoticeFeed,
  useOrderRing,
  useTitleAlert,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import {
  NOTICES_STORAGE,
  ordersAnswered,
  WAITING_ORDERS_PATH,
} from '../notifications/orders-answered.ts';
import { panelChime } from '../notifications/panel-chime.ts';
import {
  NO_KINDS,
  ORDER_RING_KINDS,
  ORDER_SOUND,
  RINGS,
  type ListedNotice,
} from '../notifications/types.ts';
import { useShopSound } from '../notifications/use-shop-sound.ts';
import { useNow } from '../orders/accept-countdown.tsx';
import { orderProblemOf } from '../orders/errors.ts';
import { RejectDialog } from '../orders/reject-dialog.tsx';
import { CounterCard } from './counter-card.tsx';
import { CounterStart } from './counter-start.tsx';
import { COUNTER_HREF, type CounterOrder } from './types.ts';
import { useCounterOrders, type CounterConnection } from './use-counter-orders.ts';
import { useWakeLock } from './use-wake-lock.ts';
import { usePanelFormat } from '../shared/use-panel-format.ts';

const ORDERS_HREF = '/orders';
/** A tap this soon after the cards moved was meant for the card that stood there before. */
const SETTLE_MILLISECONDS = 700;

interface CounterScreenProps {
  readonly csrfToken: string;
  readonly canAccept: boolean;
  /** Rejecting refunds the customer: the shop's owner only, unless they gave a role the key. */
  readonly canReject: boolean;
  /** The team page, for a member who may invite; null hides the link. */
  readonly teamHref: string | null;
  /** The store's status and the menu that changes it; left out while the Market has it off. */
  readonly status?: ReactNode;
}

/**
 * The Counter screen (panel sound design, section 8): a full-screen page for a tablet or monitor that
 * stays on in the shop. It rings as the panel's bell does, keeps the screen awake, and shows the
 * orders that wait for an answer in large type, without the customer or an amount.
 */
export function CounterScreen(props: CounterScreenProps) {
  const t = useTranslations('toast');
  const router = useRouter();
  const [started, setStarted] = useState(false);

  function start() {
    // Both need this very tap: sound is unlocked and the browser's own bars go away.
    void panelChime().unlock();
    void document.documentElement.requestFullscreen?.().catch(() => undefined);
    setStarted(true);
  }
  function exit() {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    router.push(ORDERS_HREF);
  }
  return (
    <>
      {started ? (
        <Running {...props} onExit={exit} />
      ) : (
        <CounterStart teamHref={props.teamHref} onStart={start} onExit={exit} />
      )}
      <Toaster labels={{ region: t('region'), close: t('close') }} />
    </>
  );
}

/** The states in which the ring cannot be relied on: the whole screen turns red. */
const BROKEN: ReadonlySet<CounterConnection> = new Set([
  'offline',
  'signed-out',
  'no-access',
  'off',
]);

function Running({
  csrfToken,
  canAccept,
  canReject,
  status,
  onExit,
}: CounterScreenProps & { readonly onExit: () => void }) {
  const t = useTranslations('counter');
  const n = useTranslations('notifications');
  const format = usePanelFormat();
  const chime = useMemo(panelChime, []);
  const speaks = useRef<() => boolean>(() => false);
  const feed = useNoticeFeed<ListedNotice>({
    call: callApi,
    base: 'notifications/seller/notices',
    csrfToken,
    pollMilliseconds: SELLER_POLL_MILLISECONDS,
    storageName: NOTICES_STORAGE,
    rings: RINGS,
    chime,
    quietKinds: () => (speaks.current() ? ORDER_RING_KINDS : NO_KINDS),
    // This page has no bell; it announces the waiting orders itself.
    announce: () => '',
  });
  // Before the ring, so that a poll hears of a change first.
  useShopSound(feed.onPoll, true);
  const ring = useOrderRing({
    feed,
    call: callApi,
    path: WAITING_ORDERS_PATH,
    enabled: true,
    storageName: NOTICES_STORAGE,
    rings: RINGS,
    group: ORDER_SOUND,
  });
  speaks.current = ring.speaks;
  const counter = useCounterOrders(feed.onPoll);
  const awake = useWakeLock();
  const now = useNow(5_000);
  const heading = useRef<HTMLHeadingElement>(null);
  const [accepting, setAccepting] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<CounterOrder | null>(null);
  const answering = useRef(false);

  const { connection } = counter;
  const broken = BROKEN.has(connection);
  // Past its deadline an order is about to be cancelled: no answer helps any more.
  const orders = counter.orders.filter(
    ({ acceptBy }) => acceptBy === null || Date.parse(acceptBy) > now,
  );
  const waiting = broken ? 0 : counter.waiting - (counter.orders.length - orders.length);
  useTitleAlert(waiting === 0 ? null : n('orders-waiting.tab-title', { count: waiting }));

  const places = orders.map((order) => order.sellerOrderId).join();
  const movedAt = useRef(0);
  useEffect(() => {
    movedAt.current = Date.now();
  }, [places]);

  async function accept(order: CounterOrder) {
    if (answering.current || Date.now() - movedAt.current < SETTLE_MILLISECONDS) return;
    answering.current = true;
    setAccepting(order.sellerOrderId);
    const result = await callApi<unknown>(
      'POST',
      `ordering/seller/orders/counter/${order.sellerOrderId}/accept`,
      {},
      csrfToken,
    );
    answering.current = false;
    setAccepting(null);
    if (result.ok) {
      toast.success(t('accepted', { id: order.reference }));
      settled(order);
      return;
    }
    const problem = orderProblemOf(result.failure);
    if (problem === 'conflict' || problem === 'not-found') {
      gone(order);
      return;
    }
    // Signed out, or closed meanwhile: the next poll turns the whole screen red and says so.
    feed.checkNow();
    if (result.failure.status !== 401) toast.error(t('accept-failed', { id: order.reference }));
  }

  /** Answered here: the card leaves and the ring stops at once, unless another order waits. */
  function settled(order: CounterOrder) {
    counter.answered(order.sellerOrderId);
    ordersAnswered();
    // The button that had the focus is gone.
    heading.current?.focus();
  }

  /** Answered on another device, or cancelled, a moment ago. */
  function gone(order: CounterOrder) {
    toast.info(t('gone', { id: order.reference }));
    settled(order);
  }

  const soundOn = feed.sound.on;
  const silenced = ring.repeats && ring.silencedUntil !== null;
  const title = waiting > 0 ? t('waiting', { count: waiting }) : t('title');
  const sounds = soundOn && feed.problem !== 'blocked';
  const connected = connection === 'ok';
  const tone = broken
    ? 'bg-critical-solid text-on-accent'
    : waiting > 0
      ? 'bg-accent text-on-accent'
      : 'bg-page text-fg';

  return (
    <main
      data-counter-screen=""
      data-state={broken ? 'broken' : waiting > 0 ? 'waiting' : 'calm'}
      className={`flex min-h-dvh flex-col gap-4 p-4 md:p-6 motion-safe:transition-colors motion-safe:duration-500 ${tone}`}
    >
      <PageHeader
        title={title}
        headingRef={heading}
        actionsSlot={false}
        badges={
          broken ? null : (
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <span className="inline-flex items-center gap-1.5">
                <Icon name={!sounds ? 'alert-triangle' : silenced ? 'volume-off' : 'volume'} />
                {t(
                  !soundOn
                    ? 'sound-off'
                    : !sounds
                      ? 'sound-blocked'
                      : silenced
                        ? 'sound-silenced'
                        : 'sound-on',
                )}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Icon name={connected ? 'check' : 'clock'} />
                {t(connected ? 'connected' : 'connecting')}
              </span>
            </p>
          )
        }
        actions={
          <>
            {broken ? null : status}
            {ring.repeats && !broken ? (
              <Button variant="secondary" onClick={silenced ? ring.endSilence : ring.silence}>
                {silenced
                  ? n('orders-waiting.end-silence')
                  : n('orders-waiting.silence', { minutes: ring.silenceMinutes })}
              </Button>
            ) : null}
            <Button variant="secondary" onClick={onExit}>
              {t('exit')}
            </Button>
          </>
        }
      />
      {/* Heard once per change of the number, not at each ring or minute. */}
      <p role="status" className="sr-only">
        {waiting > 0 ? n('orders-waiting.title', { count: waiting }) : ''}
      </p>
      {broken ? (
        <Broken connection={connection} onRetry={feed.checkNow} />
      ) : (
        <>
          {silenced && ring.silencedUntil !== null ? (
            <Note icon="volume-off">
              {n('orders-waiting.silenced', {
                time: format.dateTime(new Date(ring.silencedUntil), {
                  hour: 'numeric',
                  minute: '2-digit',
                }),
              })}
            </Note>
          ) : null}
          {sounds ? null : (
            <Note
              icon="alert-triangle"
              action={
                <Button
                  onClick={() =>
                    soundOn ? feed.sound.enable() : feed.sound.setGroup(ORDER_SOUND, true)
                  }
                >
                  {t('turn-on-sound')}
                </Button>
              }
            >
              {t(soundOn ? 'blocked-note' : 'off-note')}
            </Note>
          )}
          {awake === 'refused' || awake === 'unsupported' ? (
            <Note icon="alert-triangle">{t(`awake.${awake}`)}</Note>
          ) : null}
          {orders.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
              {connection === 'loading' ? (
                <p className="text-xl">{t('loading')}</p>
              ) : (
                <>
                  <p aria-hidden="true" className="text-6xl font-bold text-success-fg">
                    0
                  </p>
                  <p className="text-2xl font-semibold">{t('none')}</p>
                  <p className="text-fg-secondary">
                    {t(!sounds ? 'none-silent' : counter.manual ? 'none-help' : 'automatic')}
                  </p>
                </>
              )}
            </div>
          ) : (
            <ul className="grid flex-1 content-start gap-4 md:grid-cols-2 xl:grid-cols-3">
              {orders.map((order) => (
                <CounterCard
                  key={order.sellerOrderId}
                  order={order}
                  accepting={accepting === order.sellerOrderId}
                  busy={accepting !== null && accepting !== order.sellerOrderId}
                  canAccept={canAccept}
                  canReject={canReject}
                  onAccept={() => void accept(order)}
                  onReject={() => setRejecting(order)}
                />
              ))}
            </ul>
          )}
          {waiting > orders.length ? <p>{t('more', { count: waiting - orders.length })}</p> : null}
          <footer className="flex flex-wrap items-center justify-between gap-3">
            <p>{t('volume', { value: n(`sound.volume.${feed.sound.volume}`) })}</p>
            <Button variant="secondary" onClick={feed.sound.test}>
              {n('sound.test')}
            </Button>
          </footer>
        </>
      )}
      {rejecting === null ? null : (
        <RejectDialog
          open
          order={rejecting}
          csrfToken={csrfToken}
          counter={{ onStale: () => gone(rejecting) }}
          onClose={() => setRejecting(null)}
          onDone={() => settled(rejecting)}
        />
      )}
    </main>
  );
}

function Note({
  icon,
  action,
  children,
}: {
  readonly icon: 'volume-off' | 'alert-triangle';
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface p-4 text-fg">
      <Icon name={icon} />
      <p className="min-w-0 flex-1 basis-40">{children}</p>
      {action}
    </div>
  );
}

/** Why the ring is not working, in place of the orders. */
function Broken({
  connection,
  onRetry,
}: {
  readonly connection: CounterConnection;
  readonly onRetry: () => void;
}) {
  const t = useTranslations('counter.broken');
  return (
    <div
      role="alert"
      className="flex flex-1 flex-col items-center justify-center gap-4 text-center"
    >
      <Icon name="alert-triangle" className="size-16" />
      <p className="text-2xl font-semibold">{t('title')}</p>
      <p className="max-w-160 text-lg">{t(connection)}</p>
      {connection === 'signed-out' ? (
        <LinkButton variant="secondary" href={withReturnTo('/session-ended', COUNTER_HREF)}>
          {t('sign-in')}
        </LinkButton>
      ) : connection === 'offline' ? (
        <Button variant="secondary" onClick={onRetry}>
          {t('retry')}
        </Button>
      ) : null}
    </div>
  );
}
