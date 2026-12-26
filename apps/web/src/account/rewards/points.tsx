'use client';

import { useRef, useState } from 'react';
import { formatNumber } from '../../format/number.ts';
import { ltr } from '../../i18n/bidi.ts';
import { ReadAgain } from './history-parts.tsx';
import type { MyPoints, PointsReward, Redemption } from './points-api.ts';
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

/** The buyer's points (marketing plan section 10): the balance, what it buys, and where it went. */
export function Points({
  points,
  onSettled,
}: {
  readonly points: MyPoints;
  /** A press on Get has ended: what it may have changed is read again. */
  readonly onSettled: (reward: PointsReward) => void;
}) {
  const { t, nameOf, titleOf, termsOf, limitsOf } = usePointsWords();
  const { available, pending, expiryMonths, redemptions } = points;
  const [asked, setAsked] = useState<{
    readonly reward: PointsReward;
    readonly points: MyPoints;
  } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // One key per reward and price until its answer is known: a press after a lost answer asks about the
  // same redemption, and never takes the points a second time.
  const keys = useRef(new Map<string, string>());
  // One that nobody can take now is not an offer.
  const rewards = points.rewards.filter(({ standing }) => standing !== 'NOT_AVAILABLE');
  const keyOf = (reward: PointsReward, version: number) => `${reward.id}|${version}`;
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
        {expiryMonths === null ? null : <p>{t('stay', { months: expiryMonths })}</p>}
      </div>
      <h3>{t('use-title')}</h3>
      {rewards.length === 0 ? (
        <p className="rw-note">{t('nothing')}</p>
      ) : (
        <ul className="pt-list">
          {rewards.map((reward) => (
            <li key={reward.id}>
              <div>
                <b>{titleOf(reward.benefit)}</b>
                <small>{[...termsOf(reward.benefit), ...limitsOf(reward)].join(' · ')}</small>
              </div>
              <b className="pt-cost">{t('count', { count: reward.points })}</b>
              <Action
                reward={reward}
                available={available}
                onGet={() => setAsked({ reward, points })}
              />
            </li>
          ))}
        </ul>
      )}
      {redemptions.length === 0 ? null : <Used redemptions={redemptions} />}
      {asked === null ? null : (
        <RedeemDialog
          reward={asked.reward}
          points={asked.points}
          requestKey={() => {
            const key = keyOf(asked.reward, asked.points.version);
            const kept = keys.current.get(key) ?? crypto.randomUUID();
            keys.current.set(key, kept);
            return kept;
          }}
          onAnswered={() => keys.current.delete(keyOf(asked.reward, asked.points.version))}
          onSettled={() => onSettled(asked.reward)}
          onClose={() => {
            setAsked(null);
            // The button may have gone with the points: the focus then goes to the heading.
            requestAnimationFrame(() => {
              const at = document.activeElement;
              if (at === null || at === document.body) heading.current?.focus();
            });
          }}
        />
      )}
    </section>
  );
}
