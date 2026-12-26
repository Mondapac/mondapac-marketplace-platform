'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AccountFrame } from '../account-area.tsx';
import { useClub, type Club } from '../club/club-api.ts';
import { ClubBenefits, ClubUnknown } from '../club/club-card.tsx';
import { useClubWords } from '../club/use-club-words.ts';
import { useMyInvites, useReceived } from '../invite/invite-api.ts';
import { InviteCard, InvitesFailed, ReceivedCard } from '../invite/invite-cards.tsx';
import { useWallet } from '../wallet-api.ts';
import { Coupons, CouponsFailed } from './coupons.tsx';
import { useRewardHistory, useSavings } from './history-api.ts';
import { LatestActivity, SavedPill } from './history-parts.tsx';
import { nearMission, nextStepOf, readyReward } from './next-step.ts';
import { forgetEarning } from './earning-api.ts';
import { useMyPoints, type MyPoints } from './points-api.ts';
import { Points, PointsFailed } from './points.tsx';
import { useMyRewards } from './rewards-api.ts';
import {
  InviteStepCard,
  MissionStepCard,
  NextStepCard,
  PointsStepCard,
  WelcomeCard,
} from './side-card.tsx';
import { TopCard } from './top-card.tsx';
import { useRewardWords } from './use-reward-words.ts';

/** The time of the page, moved on each minute so that a coupon that ends stops being offered. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** What the level gives, and the way to the club's own page. */
function LevelBenefits({ club, retry }: { readonly club: Club; readonly retry: () => void }) {
  const t = useTranslations('account.rewards');
  const clubText = useTranslations('account.club');
  const { wordsOf } = useClubWords();
  const { benefits } = club;
  // A level that gives nothing yet has no benefits to head, only the way to the club.
  const isEmpty = benefits?.length === 0;
  return (
    <section className="ac-card club-card" aria-labelledby="rw-benefits-h">
      <div className="club-head">
        <h2 id="rw-benefits-h">
          {isEmpty ? clubText('name') : t('benefits', { plan: wordsOf(club, true).plan })}
        </h2>
        <Link className="lnk" href="/account/club">
          {t('club-details')}
        </Link>
      </div>
      {benefits === null ? (
        <>
          <p className="club-note">{clubText('unknown')}</p>
          <button type="button" className="btn ghost small" onClick={retry}>
            {t('retry')}
          </button>
        </>
      ) : isEmpty ? null : (
        <ClubBenefits benefits={benefits} />
      )}
    </section>
  );
}

/**
 * `/account/rewards` (marketing plan section 11): the buyer's level, points, store credit and
 * coupons in one place, with the one thing worth doing next. Each block has its own read: one that fails says so and
 * can be tried again, and the others stay. A part that is off, or not built yet, is not on the page.
 */
export function RewardsPage() {
  const { t, timeZone } = useRewardWords();
  const title = useTranslations('account.titles')('rewards');
  const { state: mine, reload } = useMyRewards();
  const { state: walletState, retry: retryWallet } = useWallet();
  const { state: clubState, retry: retryClub, retrying } = useClub();
  const { state: pointsState, reload: reloadPoints } = useMyPoints();
  const friends = useMyInvites();
  const received = useReceived();
  const savings = useSavings();
  // More than the newest rows shown, in case one of them is a row of nothing.
  const history = useRewardHistory(10);
  const now = useNow();
  // Signed in on this page: what the server read before, for nobody, has no time zone of the Market.
  const router = useRouter();
  const [hadZone] = useState(timeZone !== null);
  useEffect(() => {
    if (!hadZone) router.refresh();
  }, [hadZone, router]);

  // What stands on top depends on these answers, so it waits for them once; later reads (Try again)
  // change their own part only.
  const isWaiting =
    mine.kind === 'loading' ||
    walletState.kind === 'loading' ||
    clubState.kind === 'loading' ||
    pointsState.kind === 'loading' ||
    friends.state.kind === 'loading' ||
    received.state.kind === 'loading' ||
    savings.state.kind === 'loading';
  const [settled, setSettled] = useState(false);
  const [retried, setRetried] = useState(false);
  useEffect(() => {
    if (!isWaiting) setSettled(true);
  }, [isWaiting]);

  // One that ends while the page is open is over, as the server says on the next read.
  const rewards =
    mine.kind === 'ok'
      ? {
          ...mine.rewards,
          coupons: mine.rewards.coupons.map((coupon) =>
            coupon.state === 'ready' && coupon.endsAt !== null && Date.parse(coupon.endsAt) <= now
              ? { ...coupon, state: 'ended' as const }
              : coupon,
          ),
        }
      : null;
  const club = clubState.kind === 'ok' ? clubState.club : null;
  const ready = (rewards?.coupons ?? []).filter(({ state }) => state === 'ready');
  // Credit of zero, with nothing set aside, is left out.
  const wallet =
    walletState.kind === 'failed' ||
    walletState.kind === 'loading' ||
    (walletState.kind === 'ok' &&
      (walletState.wallet.available.amount > 0 || walletState.wallet.held.amount > 0))
      ? walletState
      : null;
  const step =
    timeZone === null
      ? null
      : nextStepOf({
          coupons: ready,
          wallet: walletState.kind === 'ok' ? walletState.wallet : null,
          now,
          timeZone,
        });
  // The program can go off while a buyer has the window open: what it says stays until it is closed.
  const [hasWindow, setHasWindow] = useState(false);
  const [lastPoints, setLastPoints] = useState<MyPoints | null>(null);
  if (pointsState.kind === 'ok' && pointsState.points !== lastPoints) {
    setLastPoints(pointsState.points);
  }
  const points =
    pointsState.kind === 'ok'
      ? pointsState.points
      : hasWindow && pointsState.kind === 'off'
        ? lastPoints
        : null;
  // Credit that checkout does not take yet is said beside it, and is never the next step.
  // The last answer counts while it is read again, and without one the note stands: points spent on
  // credit do not come back.
  const [spendsCredit, setSpendsCredit] = useState(false);
  if (walletState.kind === 'ok' && walletState.wallet.spendsAtCheckout !== spendsCredit) {
    setSpendsCredit(walletState.wallet.spendsAtCheckout);
  }
  const creditWaits = !spendsCredit;
  const counted = points !== null && (points.available !== 0 || points.pending > 0) ? points : null;
  const reached =
    points === null
      ? null
      : readyReward(
          points.rewards.filter(
            ({ benefit }) =>
              !(benefit.kind === 'credit' && creditWaits) &&
              // One free delivery in hand is used first.
              !(
                benefit.kind === 'free-delivery' &&
                ready.some(({ reward }) => reward.kind === 'free-delivery')
              ),
          ),
        );
  const mission = nearMission(points);
  const hasCard = club !== null || counted !== null || wallet !== null || ready.length > 0;
  const firstOrder = rewards?.firstOrder ?? null;
  const hasCoupons = rewards !== null && (rewards.canAddCode || rewards.coupons.length > 0);

  // A part read again with Try again can turn out to be nothing, and then goes with its button: the
  // focus moves to the first heading that stays. A part that is there takes the focus itself.
  const top = useRef<HTMLDivElement>(null);
  const creditRetried = useRef(false);
  const isCreditGone = wallet === null;
  const areCouponsGone = retried && rewards !== null && !hasCoupons;
  useLayoutEffect(() => {
    if (!areCouponsGone && !(isCreditGone && creditRetried.current)) return;
    creditRetried.current = false;
    (top.current?.querySelector('h2') ?? document.getElementById('coupons'))?.focus();
  }, [isCreditGone, areCouponsGone]);
  // Known to have nothing here yet: not a member whose level could not be read, nor one with a past.
  const invites = friends.state.kind === 'ok' ? friends.state.value : null;
  // An invite the buyer came by is here while there is something to do about it.
  const own = received.state.kind === 'ok' ? received.state.value.invite : null;
  const invited = own?.state === 'waiting' && own.expiresAt !== null ? own : null;
  const isNew = !hasCard && rewards?.coupons.length === 0 && clubState.kind !== 'unknown';
  return (
    <AccountFrame title={null}>
      <div className="rw-title">
        <h1 id="rw-title" tabIndex={-1}>
          {title}
        </h1>
        {isWaiting && !settled ? null : <SavedPill state={savings.state} retry={savings.reload} />}
      </div>
      {isWaiting && !settled ? (
        <section className="ac-card" aria-busy="true">
          <p className="rw-note" role="status">
            {t('loading')}
          </p>
        </section>
      ) : (
        <div className="rw-top" ref={top}>
          {hasCard ? (
            <TopCard
              club={club}
              wallet={wallet}
              retryWallet={() => {
                creditRetried.current = true;
                retryWallet();
              }}
              points={counted}
              ready={ready}
              now={now}
            />
          ) : null}
          {step !== null ? (
            <NextStepCard step={step} />
          ) : mission !== null ? (
            <MissionStepCard mission={mission} />
          ) : firstOrder !== null || isNew ? (
            <WelcomeCard firstOrder={firstOrder} />
          ) : points !== null && reached !== null ? (
            <PointsStepCard points={points} reward={reached} />
          ) : invites !== null &&
            invites.code !== null &&
            invites.rewarded < invites.maxRewarded ? (
            <InviteStepCard invites={invites} />
          ) : null}
        </div>
      )}
      {invited === null ? null : <ReceivedCard invite={invited} quiet />}
      {pointsState.kind === 'failed' ? <PointsFailed retry={reloadPoints} /> : null}
      {points === null ? null : (
        <Points
          points={points}
          creditWaits={creditWaits}
          reload={reloadPoints}
          onWindow={setHasWindow}
          onSettled={(benefit) => {
            void reloadPoints();
            // The part that has the new reward.
            if (benefit.kind === 'credit') retryWallet();
            else if (benefit.kind === 'plan') {
              // The product pages and the cart then count at the new level.
              forgetEarning();
              retryClub();
            } else void reload();
            void history.reload();
          }}
        />
      )}
      {mine.kind === 'failed' ? (
        <CouponsFailed
          retry={() => {
            setRetried(true);
            return reload();
          }}
        />
      ) : rewards !== null && hasCoupons ? (
        <Coupons rewards={rewards} reload={reload} now={now} focus={retried} />
      ) : null}
      {invites === null ? null : <InviteCard invites={invites} />}
      {friends.state.kind === 'failed' || received.state.kind === 'failed' ? (
        <InvitesFailed
          part={friends.state.kind === 'failed' ? 'failed' : 'failed-received'}
          next={['ivp-card-h', 'ivp-got-h', 'coupons']}
          retry={() => Promise.all([friends.reload(), received.reload()])}
        />
      ) : null}
      {clubState.kind === 'unknown' ? <ClubUnknown retry={retryClub} retrying={retrying} /> : null}
      <div className="rw-top rw-last">
        {club === null ? null : <LevelBenefits club={club} retry={retryClub} />}
        <LatestActivity state={history.state} retry={history.reload} />
      </div>
    </AccountFrame>
  );
}
