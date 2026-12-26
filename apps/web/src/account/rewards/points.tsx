'use client';

import { useEffect, useRef, useState } from 'react';
import { formatDate } from '../../format/date.ts';
import { formatNumber } from '../../format/number.ts';
import { ltr } from '../../i18n/bidi.ts';
import { EarnMore } from './earn-more.tsx';
import { ReadAgain } from './history-parts.tsx';
import type { Benefit, MyPoints, PointsReward, Redemption } from './points-api.ts';
import { RedeemDialog } from './redeem-dialog.tsx';
import { usePointsWords } from './use-points-words.ts';
import { useRewardWords } from './use-reward-words.ts';

/** The points could not be read. */
export function PointsFailed({ retry }: { readonly retry: () => Promise<unknown> }) {
  const { t } = usePointsWords();
  return (
    <section className="ac-card pt" id="points" aria-labelledby="points-h">
      <h2 id="points-h">{t('points')}</h2>
      <ReadAgain failed={t('failed')} retry={retry} next={['points-h', 'coupons']} />
    </section>
  );
}

/** What stands beside a reward: its button, or why there is none. */
function Action({
  reward,
  available,
  onGet,
}: {
  readonly reward: PointsReward;
  readonly available: number;
  readonly onGet: () => void;
}) {
  const { t, inTextOf } = usePointsWords();
  switch (reward.standing) {
    case 'AVAILABLE':
      return (
        <button
          type="button"
          className="btn small"
          aria-haspopup="dialog"
          aria-label={t('get-named', { reward: inTextOf(reward.benefit) })}
          onClick={onGet}
        >
          {t('get')}
        </button>
      );
    case 'NOT_ENOUGH_POINTS':
      return <span>{t('to-go', { count: Math.max(1, reward.points - available) })}</span>;
    case 'MONTH_LIMIT':
      return <span>{t('next-month')}</span>;
    case 'YEAR_LIMIT':
      return <span>{t('next-year')}</span>;
    case 'NOT_AVAILABLE':
      return null;
  }
}

/** Where the points went: also the way back to a reward whose window was closed too early. */
function Used({ redemptions }: { readonly redemptions: readonly Redemption[] }) {
  const { t, locale, titleOf } = usePointsWords();
  const { dayOf } = useRewardWords();
  return (
    <>
      <h3>{t('used-title')}</h3>
      <ul className="rw-log pt-log">
        {redemptions.map(({ id, state, refusal, points, benefit, at }) => (
          <li key={id}>
            <time dateTime={at}>{dayOf(at)}</time>
            <div>
              <span>{titleOf(benefit)}</span>
              {state === 'DONE' ? null : (
                <small>
                  {state === 'HELD' ? t('being-made') : t(`returned-${refusal ?? 'NOT_AVAILABLE'}`)}
                </small>
              )}
            </div>
            {/* Points that came back cost nothing. */}
            <b>{state === 'RETURNED' ? null : ltr(`−${formatNumber(points, locale)}`, locale)}</b>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The waits between looks at the page while a reward is being made: about ten minutes in all. */
const HELD_LOOKS_MS = [4000, 8000, 15_000, 30_000, 60_000, 120_000, 180_000, 180_000];

/** Reads the page again while a reward is being made, and once more when it is there or came back. */
function useHeld(
  redemptions: readonly Redemption[],
  reload: () => Promise<void>,
  onSettled: (benefit: Benefit) => void,
): void {
  const latest = useRef({ reload, onSettled });
  useEffect(() => {
    latest.current = { reload, onSettled };
  });
  const held = redemptions.filter(({ state }) => state === 'HELD').map(({ id }) => id);
  const key = held.join();
  useEffect(() => {
    if (key === '') return;
    let timer: number;
    const look = (turn: number) => {
      const wait = HELD_LOOKS_MS[turn];
      if (wait === undefined) return;
      timer = window.setTimeout(() => {
        void latest.current.reload().then(() => {
          if (timer !== 0) look(turn + 1);
        });
      }, wait);
    };
    look(0);
    return () => {
      window.clearTimeout(timer);
      timer = 0;
    };
  }, [key]);
  const before = useRef<readonly string[]>([]);
  useEffect(() => {
    for (const { id, state, benefit } of redemptions) {
      if (state !== 'HELD' && before.current.includes(id)) latest.current.onSettled(benefit);
    }
    before.current = redemptions.filter(({ state }) => state === 'HELD').map(({ id }) => id);
  }, [redemptions]);
}

/** The buyer's points (marketing plan section 10): the balance, what it buys, and where it went. */
export function Points({
  points,
  creditWaits,
  reload,
  onSettled,
  onWindow,
}: {
  readonly points: MyPoints;
  /** Checkout does not take store credit yet. */
  readonly creditWaits: boolean;
  readonly reload: () => Promise<void>;
  /** A press on Get has ended, or a reward is there: what it may have changed is read again. */
  readonly onSettled: (benefit: Benefit) => void;
  /** The window before points are used is open: the block has to stay until it is closed. */
  readonly onWindow: (isOpen: boolean) => void;
}) {
  const { t, locale, nameOf, titleOf, termsOf, limitsOf } = usePointsWords(creditWaits);
  const { available, pending, expiryMonths, endsOn, endIsOver, redemptions } = points;
  const [asked, setAsked] = useState<{
    readonly reward: PointsReward;
    readonly points: MyPoints;
  } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // One key per reward until its answer is known, with the version it was first sent for: a press after a
  // lost answer asks about the same redemption, and never takes the points a second time, also when the
  // prices changed in between.
  const requests = useRef(new Map<string, { readonly key: string; readonly version: number }>());
  useHeld(redemptions, reload, onSettled);
  // The button that had the focus can go with a read after the window closed: the heading takes it.
  const watchesFocusUntil = useRef(0);
  const focusStays = () => {
    const at = document.activeElement;
    if (at === null || at === document.body) heading.current?.focus();
  };
  useEffect(() => {
    if (Date.now() > watchesFocusUntil.current) return;
    watchesFocusUntil.current = 0;
    focusStays();
  }, [points]);
  // One that nobody can take now is not an offer.
  const rewards = points.rewards.filter(({ standing }) => standing !== 'NOT_AVAILABLE');
  return (
    <section className="ac-card pt" id="points" aria-labelledby="points-h">
      <h2 id="points-h" ref={heading} tabIndex={-1}>
        {nameOf(points)}
      </h2>
      <div className="pt-sum">
        <p className="pt-total">
          {available > 0
            ? t('count', { count: available })
            : available < 0
              ? t('below-zero', { count: -available })
              : t('none')}
        </p>
        {available < 0 ? <p>{t('below-zero-body')}</p> : null}
        {pending > 0 ? (
          <p>{t('on-the-way', { count: pending })}</p>
        ) : available === 0 ? (
          <p>{t('none-body')}</p>
        ) : null}
        {endsOn !== null ? (
          <p>
            {t(endIsOver ? 'end-over' : 'end', {
              day: formatDate(endsOn, locale, { dateStyle: 'long' }),
            })}
          </p>
        ) : expiryMonths === null ? null : (
          <p>{t('stay', { months: expiryMonths })}</p>
        )}
      </div>
      <h3>{t('use-title')}</h3>
      {rewards.length === 0 ? (
        <p className="rw-note">{t(endsOn === null ? 'nothing' : 'nothing-now')}</p>
      ) : (
        <ul className="pt-list">
          {rewards.map((reward) => (
            <li key={reward.id}>
              <div>
                <b>{titleOf(reward.benefit)}</b>
                <small>
                  {/* What is said of store credit is a sentence, so it stands last. */}
                  {(reward.benefit.kind === 'credit'
                    ? [...limitsOf(reward), ...termsOf(reward.benefit)]
                    : [...termsOf(reward.benefit), ...limitsOf(reward)]
                  ).join(' · ')}
                </small>
              </div>
              <b className="pt-cost">{t('count', { count: reward.points })}</b>
              <Action
                reward={reward}
                available={available}
                onGet={() => {
                  watchesFocusUntil.current = 0;
                  setAsked({ reward, points });
                  onWindow(true);
                }}
              />
            </li>
          ))}
        </ul>
      )}
      {points.activities === null ? null : <EarnMore activities={points.activities} />}
      {redemptions.length === 0 ? null : <Used redemptions={redemptions} />}
      {asked === null ? null : (
        <RedeemDialog
          reward={asked.reward}
          available={asked.points.available}
          creditWaits={creditWaits}
          request={() => {
            const { version } = asked.points;
            const before = requests.current.get(asked.reward.id);
            const kept = before ?? { key: crypto.randomUUID(), version };
            requests.current.set(asked.reward.id, kept);
            return { ...kept, isAgain: before !== undefined };
          }}
          onAnswered={() => requests.current.delete(asked.reward.id)}
          onSettled={() => onSettled(asked.reward.benefit)}
          onClose={() => {
            setAsked(null);
            onWindow(false);
            watchesFocusUntil.current = Date.now() + 10_000;
            requestAnimationFrame(focusStays);
          }}
        />
      )}
    </section>
  );
}
