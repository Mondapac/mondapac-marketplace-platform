'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { formatInstantDay } from '../../format/instant.ts';
import { formatMoney } from '../../format/money.ts';
import { ltr } from '../../i18n/bidi.ts';
import { Icon } from '../../icons/icon.tsx';
import type { Money } from '../../storefront/types.ts';
import type { HistoryPage, ReadState, RewardEvent, Savings } from './history-api.ts';
import { useRewardWords } from './use-reward-words.ts';

export const HISTORY_PATH = '/account/rewards/history';

/** The words of the history. Every number comes from the API's answer. */
function useHistoryWords() {
  const t = useTranslations('account.history');
  const { locale, timeZone } = useRewardWords();
  /** "+A$2.40" or "−A$5.00". */
  const signed = ({ amount, currency }: Money): string =>
    ltr(
      `${amount < 0 ? '−' : '+'}${formatMoney({ amount: Math.abs(amount), currency }, locale)}`,
      locale,
    );
  /** The day, with its year only when that is not this one; null while no time zone is known. */
  const dayOf = (at: string): string | null => {
    if (timeZone === null) return null;
    const yearOf = (date: Date) =>
      new Intl.DateTimeFormat('en-AU', { year: 'numeric', timeZone }).format(date);
    return formatInstantDay(at, locale, yearOf(new Date(at)) !== yearOf(new Date()), timeZone);
  };
  return { t, locale, signed, dayOf };
}

/**
 * A part that could not be read, with its button. The button stays while the part is read again, so
 * that the focus stays too; once the part is there it takes the focus (`next`: ids, best first).
 */
export function ReadAgain({
  failed,
  retry,
  next,
}: {
  readonly failed: string;
  readonly retry: () => Promise<unknown>;
  readonly next: readonly string[];
}) {
  const { t } = useHistoryWords();
  const [retrying, setRetrying] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const again = async () => {
    setRetrying(true);
    await retry();
    setRetrying(false);
    requestAnimationFrame(() => {
      if (button.current !== null) return;
      next
        .map((id) => document.getElementById(id))
        .find((found) => found !== null)
        ?.focus();
    });
  };
  return (
    <>
      <p className="rw-note" role="status">
        {retrying ? t('loading') : failed}
      </p>
      <button
        ref={button}
        type="button"
        className="lnk"
        aria-disabled={retrying}
        onClick={retrying ? undefined : () => void again()}
      >
        {t('retry')}
      </button>
    </>
  );
}

/** What the buyer saved this year, beside the title of Rewards. Nothing saved yet is not said. */
export function SavedPill({
  state,
  retry,
}: {
  readonly state: ReadState<Savings>;
  readonly retry: () => Promise<unknown>;
}) {
  const { t, locale } = useHistoryWords();
  if (state.kind === 'failed') {
    return (
      <div className="rw-saved-failed">
        <ReadAgain failed={t('savings-failed')} retry={retry} next={['rw-saved', 'rw-title']} />
      </div>
    );
  }
  if (state.kind !== 'ok' || state.value.total.amount <= 0) return null;
  return (
    <Link className="rw-saved" id="rw-saved" href={HISTORY_PATH}>
      <Icon name="check" />
      <span>{t('saved', { amount: formatMoney(state.value.total, locale) })}</span>
    </Link>
  );
}

/** The rows of the history: the day, what it was, and how much came or went. */
export function EventList({
  events,
  withOrders = false,
}: {
  readonly events: readonly RewardEvent[];
  /** Each row that has one leads to its order. */
  readonly withOrders?: boolean;
}) {
  const { t, signed, dayOf } = useHistoryWords();
  return (
    <ul className={withOrders ? 'rw-log wide' : 'rw-log'}>
      {events.map(({ id, kind, at, amount, orderId }) => {
        const day = dayOf(at);
        return (
          <li key={id} id={`rw-log-${id}`} tabIndex={-1}>
            <time dateTime={at}>{day}</time>
            <div>
              <span>{t(`kinds.${kind}`)}</span>
              {withOrders && orderId !== null ? (
                <Link
                  className="lnk"
                  href={`/account/orders/${orderId}`}
                  aria-label={
                    day === null ? undefined : t('order-named', { what: t(`kinds.${kind}`), day })
                  }
                >
                  {t('order')}
                </Link>
              ) : null}
            </div>
            <b className={amount.amount > 0 ? 'in' : undefined}>{signed(amount)}</b>
          </li>
        );
      })}
    </ul>
  );
}

const NEWEST = 3;

/** The newest rows on Rewards, with the way to all of them. A buyer with none has no such part. */
export function LatestActivity({
  state,
  retry,
}: {
  readonly state: ReadState<HistoryPage>;
  readonly retry: () => Promise<unknown>;
}) {
  const { t } = useHistoryWords();
  if (state.kind !== 'failed' && (state.kind !== 'ok' || state.value.events.length === 0)) {
    return null;
  }
  return (
    <section className="ac-card rw-coupons" aria-labelledby="rw-latest-h">
      <div className="club-head">
        <h2 id="rw-latest-h" tabIndex={-1}>
          {t('latest')}
        </h2>
        {state.kind === 'ok' ? (
          <Link className="lnk" href={HISTORY_PATH} aria-label={t('see-all-named')}>
            {t('see-all')}
          </Link>
        ) : null}
      </div>
      {state.kind === 'ok' ? (
        <EventList events={state.value.events.slice(0, NEWEST)} />
      ) : (
        <ReadAgain failed={t('failed')} retry={retry} next={['rw-latest-h', 'rw-title']} />
      )}
    </section>
  );
}
