'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { formatMoney } from '../../format/money.ts';
import { AccountEmpty, AccountFrame } from '../account-area.tsx';
import { useRewardHistory, useSavings, type HistoryPage, type Savings } from './history-api.ts';
import { EventList, ReadAgain } from './history-parts.tsx';
import { useRewardWords } from './use-reward-words.ts';

const PAGE = 20;

/** What the year's savings are made of, and what is not one. */
function SavingsCard({ savings }: { readonly savings: Savings }) {
  const t = useTranslations('account.history');
  const { locale } = useRewardWords();
  const parts = [
    ['discounts', savings.discount],
    ['delivery', savings.delivery],
    ['credit', savings.credit],
  ] as const;
  const isNothing = savings.total.amount <= 0;
  return (
    <section className="ac-card rw-sum" aria-labelledby="rw-sum-h">
      <h2 id="rw-sum-h" tabIndex={-1}>
        {t('savings', { year: String(savings.year) })}
      </h2>
      {isNothing ? (
        <p className="rw-note">{t('savings-none')}</p>
      ) : (
        <>
          <p className="rw-total">{formatMoney(savings.total, locale)}</p>
          <dl>
            {parts.map(([key, money]) =>
              money.amount > 0 ? (
                <div key={key}>
                  <dt>{t(key)}</dt>
                  <dd>{formatMoney(money, locale)}</dd>
                </div>
              ) : null,
            )}
          </dl>
          <p className="rw-note">{t('savings-note')}</p>
        </>
      )}
    </section>
  );
}

/** The rows, and the next ones with "Show more", which keeps what is there when it fails. */
function Activity({
  page: { events, nextCursor },
  more,
}: {
  readonly page: HistoryPage;
  readonly more: () => Promise<boolean>;
}) {
  const t = useTranslations('account.history');
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState(false);
  // The first new row takes the focus, or the heading when the page had none that can be shown.
  const newFrom = useRef<number | null>(null);
  useEffect(() => {
    const from = newFrom.current;
    if (from === null) return;
    newFrom.current = null;
    const first = events[from];
    document.getElementById(first === undefined ? 'rw-log-h' : `rw-log-${first.id}`)?.focus();
  }, [events]);
  const show = async () => {
    newFrom.current = events.length;
    setReading(true);
    setFailed(false);
    const isRead = await more();
    if (!isRead) newFrom.current = null;
    setFailed(!isRead);
    setReading(false);
  };
  return (
    <section className="ac-card rw-coupons" aria-labelledby="rw-log-h">
      <h2 id="rw-log-h" tabIndex={-1}>
        {t('activity')}
      </h2>
      <EventList events={events} withOrders />
      <p className="rw-note" role="status">
        {reading ? t('loading') : failed ? t('more-failed') : ''}
      </p>
      {nextCursor === null ? null : (
        <button
          type="button"
          className="btn ghost"
          aria-disabled={reading}
          onClick={reading ? undefined : () => void show()}
        >
          {t('more')}
        </button>
      )}
    </section>
  );
}

/**
 * `/account/rewards/history` (marketing plan PR 3.9): what the buyer saved this year, and every coupon
 * used and movement of store credit, newest first. Each part has its own read and its own Try again.
 */
export function RewardsHistoryPage() {
  const t = useTranslations('account.history');
  const title = useTranslations('account.titles')('rewards-history');
  const savings = useSavings();
  const history = useRewardHistory(PAGE);
  const isWaiting = savings.state.kind === 'loading' || history.state.kind === 'loading';
  const isEmpty =
    history.state.kind === 'off' ||
    (history.state.kind === 'ok' &&
      history.state.value.events.length === 0 &&
      history.state.value.nextCursor === null);
  if (isWaiting) {
    return (
      <AccountFrame title={title}>
        <section className="ac-card" aria-busy="true">
          <p className="rw-note" role="status">
            {t('loading')}
          </p>
        </section>
      </AccountFrame>
    );
  }
  return (
    <AccountFrame title={title}>
      {savings.state.kind === 'ok' ? (
        <SavingsCard savings={savings.state.value} />
      ) : savings.state.kind === 'failed' ? (
        <section className="ac-card rw-coupons" aria-labelledby="rw-sum-failed-h">
          <h2 id="rw-sum-failed-h">{t('savings-title')}</h2>
          <ReadAgain failed={t('savings-failed')} retry={savings.reload} next={['rw-sum-h']} />
        </section>
      ) : null}
      {isEmpty ? (
        <AccountEmpty icon="bag" title={t('none')}>
          <p id="rw-log-h" tabIndex={-1}>
            {t('none-body')}
          </p>
        </AccountEmpty>
      ) : history.state.kind === 'ok' ? (
        <Activity page={history.state.value} more={history.more} />
      ) : (
        <section className="ac-card rw-coupons" aria-labelledby="rw-log-failed-h">
          <h2 id="rw-log-failed-h">{t('activity')}</h2>
          <ReadAgain failed={t('failed')} retry={history.reload} next={['rw-log-h']} />
        </section>
      )}
    </AccountFrame>
  );
}
