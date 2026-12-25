'use client';

import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useLayoutEffect, useRef, useState } from 'react';
import { formatInstantDay } from '../../format/instant.ts';
import { useInviteWords } from '../../invite/use-invite-words.ts';
import { useAccount } from '../account-state.tsx';
import type { MyInvites, ReceivedInvite } from './invite-api.ts';

/** How the buyer's invites stand. No friend is named, and nothing says why a reward waits. */
export function InviteCounts({ invites }: { readonly invites: MyInvites }) {
  const t = useTranslations('account.invite');
  const { moneyOf } = useInviteWords();
  const { waiting, rewarded, maxRewarded, earned } = invites;
  const counts = [
    ['waiting', waiting],
    ['rewarded', rewarded],
    ['earned', moneyOf(earned)],
    ['left', Math.max(0, maxRewarded - rewarded)],
  ] as const;
  return (
    <dl className="ivp-counts">
      {counts.map(([key, value]) => (
        <div key={key}>
          <dt>{t(`count.${key}`)}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The invite the buyer came by: what is still to do, or that it is over. */
export function ReceivedCard({
  invite: { state, reward, minOrder, expiresAt },
  focus = false,
  quiet = false,
}: {
  readonly invite: ReceivedInvite;
  /** Take the focus when it appears: it took the place of the code box. */
  readonly focus?: boolean;
  /** Beside another main button. */
  readonly quiet?: boolean;
}) {
  const t = useTranslations('account.invite.received');
  const locale = useLocale();
  const { marketTimezone } = useAccount();
  const { rewardOf, couponTermsOf, orderOf } = useInviteWords();
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (focus) heading.current?.focus();
  }, [focus]);
  // No day rather than a wrong one, for a moment after signing in on the page.
  const day =
    marketTimezone === null || expiresAt === null
      ? null
      : formatInstantDay(expiresAt, locale, true, marketTimezone);
  const terms = couponTermsOf(reward);
  return (
    <section className="rw-side ivp-got" aria-labelledby="ivp-got-h">
      <h2 id="ivp-got-h" ref={heading} tabIndex={-1}>
        {t(`${state}-title`)}
      </h2>
      {state === 'waiting' ? (
        <>
          {expiresAt === null ? null : (
            <p>
              {orderOf(minOrder)} {day === null ? null : t('by', { day })}
            </p>
          )}
          <p>
            {t('reward')} <b>{rewardOf(reward)}</b>
          </p>
          {terms === '' ? null : <p>{terms}</p>}
          <p>{t('check')}</p>
          {expiresAt === null ? null : (
            <Link className={quiet ? 'btn ghost' : 'btn'} href="/">
              {t('shop')}
            </Link>
          )}
        </>
      ) : state === 'rewarded' ? (
        <p>
          {t('reward-given')} <b>{rewardOf(reward)}</b>
        </p>
      ) : (
        <p>{t('ended-body')}</p>
      )}
    </section>
  );
}

/** The invites could not be read. The button stays while they are read again, so the focus does too. */
export function InvitesFailed({
  part = 'failed',
  retry,
  next,
}: {
  /** `failed-received`: only the invite the buyer came by could not be read. */
  readonly part?: 'failed' | 'failed-received';
  readonly retry: () => Promise<unknown>;
  /** The headings, best first, one of which takes the focus when this goes with its button. */
  readonly next: readonly string[];
}) {
  const t = useTranslations('account.invite');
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
        .find((heading) => heading !== null)
        ?.focus();
    });
  };
  return (
    <section className="ac-card rw-coupons" aria-labelledby="ivp-failed-h">
      <h2 id="ivp-failed-h">{t('card-title')}</h2>
      <p className="rw-note" role="status">
        {t(retrying ? 'loading' : part)}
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
    </section>
  );
}

/** The invites on the Rewards page: what one gives, how they stand, and the way to the page. */
export function InviteCard({ invites }: { readonly invites: MyInvites }) {
  const t = useTranslations('account.invite');
  const { moneyOf } = useInviteWords();
  const isFull = invites.rewarded >= invites.maxRewarded;
  return (
    <section className="ac-card" aria-labelledby="ivp-card-h">
      <div className="club-head">
        <h2 id="ivp-card-h" tabIndex={-1}>
          {t('card-title')}
        </h2>
        <Link className="lnk" href="/account/invite">
          {t('card-link')}
        </Link>
      </div>
      <p className="ivp-text">
        {isFull
          ? t('full', { count: invites.maxRewarded })
          : t('card-body', {
              give: moneyOf(invites.friend.reward.total),
              get: moneyOf(invites.mine.total),
            })}
      </p>
      {invites.code === null ? (
        <p className="ivp-text">{t('order-first')}</p>
      ) : (
        <InviteCounts invites={invites} />
      )}
    </section>
  );
}
