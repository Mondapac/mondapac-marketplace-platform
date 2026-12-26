'use client';

import Link from 'next/link';
import { useLayoutEffect, useRef, type ReactNode, type Ref } from 'react';
import { formatMoney } from '../../format/money.ts';
import { formatNumber } from '../../format/number.ts';
import { isolate } from '../../i18n/bidi.ts';
import { Icon } from '../../icons/icon.tsx';
import type { IconName } from '../../icons/icon-paths.tsx';
import { useAccount } from '../account-state.tsx';
import type { Club } from '../club/club-api.ts';
import { ClubBadge, ClubBar } from '../club/club-card.tsx';
import { useClubWords } from '../club/use-club-words.ts';
import { useOrdered } from '../club/you-club.tsx';
import { useTranslations } from 'next-intl';
import type { WalletState } from '../wallet-api.ts';
import { Medal } from './medal.tsx';
import type { MyPoints } from './points-api.ts';
import type { MyCoupon } from './rewards-api.ts';
import { usePointsWords } from './use-points-words.ts';
import { useRewardWords } from './use-reward-words.ts';

/** One number of the card, which leads to its own part; `note` says more about it. */
function Stat({
  icon,
  label,
  href,
  value,
  note,
  linkRef,
}: {
  readonly icon: IconName;
  readonly label: string;
  readonly href: string;
  readonly value: string;
  readonly note?: ReactNode;
  readonly linkRef?: Ref<HTMLAnchorElement>;
}) {
  return (
    <li>
      <Link href={href} ref={linkRef}>
        <span className="rw-lab">
          <Icon name={icon} />
          {label}
        </span>
        <b>{value}</b>
      </Link>
      {note}
    </li>
  );
}

/** The buyer's credit: what it is and what ends first. One that could not be read is never a zero. */
function CreditStat({
  wallet,
  retry,
  now,
}: {
  readonly wallet: WalletState;
  readonly retry: () => void;
  readonly now: number;
}) {
  const { t, locale, dayOf } = useRewardWords();
  // The credit takes the place of the button the buyer used, and its focus.
  const link = useRef<HTMLAnchorElement>(null);
  const retried = useRef(false);
  useLayoutEffect(() => {
    if (wallet.kind !== 'ok' || !retried.current) return;
    retried.current = false;
    link.current?.focus();
  }, [wallet.kind]);
  if (wallet.kind === 'failed' || wallet.kind === 'loading') {
    const isLoading = wallet.kind === 'loading';
    return (
      <li>
        <span className="rw-lab">
          <Icon name="card" />
          {t('store-credit')}
        </span>
        <small role="status">{t(isLoading ? 'loading-credit' : 'credit-failed')}</small>
        {/* It stays while the credit is read again, so that the focus stays too. */}
        <button
          type="button"
          className="lnk"
          aria-disabled={isLoading}
          onClick={
            isLoading
              ? undefined
              : () => {
                  retried.current = true;
                  retry();
                }
          }
        >
          {t('retry')}
        </button>
      </li>
    );
  }
  if (wallet.kind !== 'ok') return null;
  const { available, status, expiringSoon, spendsAtCheckout } = wallet.wallet;
  const first = expiringSoon.find(({ expiresAt }) => Date.parse(expiresAt) > now);
  const day = first === undefined ? null : dayOf(first.expiresAt);
  return (
    <Stat
      icon="card"
      label={t('store-credit')}
      href="/account/credit"
      linkRef={link}
      value={formatMoney(available, locale)}
      note={
        <>
          {status === 'active' && first !== undefined && day !== null ? (
            <small>
              {t('credit-ends', {
                amount: formatMoney(first.amount, locale),
                day,
              })}
            </small>
          ) : null}
          {status !== 'active' ? (
            <small>{t('credit-paused')}</small>
          ) : spendsAtCheckout ? null : (
            <small>{t('credit-not-yet')}</small>
          )}
        </>
      }
    />
  );
}

/** The points the buyer can use, and the ones on their way. */
function PointsStat({ points }: { readonly points: MyPoints }) {
  const { t, locale, nameOf } = usePointsWords();
  return (
    <Stat
      icon="gift"
      label={nameOf(points)}
      href="#points"
      value={formatNumber(points.available, locale)}
      note={
        points.pending > 0 ? (
          <small>{t('on-the-way-short', { count: points.pending })}</small>
        ) : null
      }
    />
  );
}

/** The level, on the way to the next one, in the words of the club card. */
function Level({ club }: { readonly club: Club }) {
  const ordered = useOrdered();
  const { wordsOf } = useClubWords();
  const { headline, rest, notes, measure } = wordsOf(club, ordered);
  return (
    <div className="rw-level">
      {measure === null ? null : <ClubBar measure={measure} plain />}
      <p>
        <b>{headline}</b>
        {rest === null ? null : <span>{rest}</span>}
        {notes.length === 0 ? null : <span>{notes.join(' ')}</span>}
      </p>
    </div>
  );
}

/**
 * The card on top: the buyer, the club level while the club is on, their points, store credit and
 * ready coupons. A number that is not there (no points, no credit, no coupon) is left out, not shown as zero.
 */
export function TopCard({
  club,
  wallet,
  retryWallet,
  points,
  ready,
  now,
}: {
  readonly club: Club | null;
  /** Null while there are none, and none on their way. */
  readonly points: MyPoints | null;
  /** Null for a wallet there is nothing to say about. */
  readonly wallet: WalletState | null;
  readonly retryWallet: () => void;
  readonly ready: readonly MyCoupon[];
  readonly now: number;
}) {
  const { t, locale, daysOf } = useRewardWords();
  const clubText = useTranslations('account.club');
  const { wordsOf } = useClubWords();
  const { profile } = useAccount();
  const name = profile.fullName.trim();
  const days = ready.flatMap(({ endsAt }) => daysOf(endsAt, now) ?? []);
  const soonest = days.length === 0 ? null : Math.min(...days);
  const hasStats = points !== null || wallet !== null || ready.length > 0;
  return (
    <section className="rw-card" aria-labelledby="rw-card-h">
      <div className="rw-head">
        {club === null ? null : <Medal tone={club.plan.tone} />}
        <div>
          {name === '' ? null : <p>{isolate(name, locale)}</p>}
          <h2 id="rw-card-h" tabIndex={-1}>
            {club === null ? t('your-rewards') : clubText('name')}
          </h2>
        </div>
        {club === null ? null : (
          <ClubBadge tone={club.plan.tone}>
            <span className="sr-only">{clubText('your-level')} </span>
            {wordsOf(club, true).plan}
          </ClubBadge>
        )}
      </div>
      {club === null ? null : <Level club={club} />}
      {hasStats ? (
        <ul className="rw-stats">
          {points === null ? null : <PointsStat points={points} />}
          {wallet === null ? null : <CreditStat wallet={wallet} retry={retryWallet} now={now} />}
          {ready.length === 0 ? null : (
            <Stat
              icon="tag"
              label={t('coupons-count')}
              href="#coupons"
              value={String(ready.length)}
              note={
                soonest === null ? null : (
                  <small>
                    {t('ends-in-count', {
                      days: soonest,
                      count: days.filter((day) => day === soonest).length,
                    })}
                  </small>
                )
              }
            />
          )}
        </ul>
      ) : null}
    </section>
  );
}
