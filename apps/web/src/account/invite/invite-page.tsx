'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useId, useRef, useState, type FormEvent } from 'react';
import { Icon } from '../../icons/icon.tsx';
import { clearInvite } from '../../invite/invite-cookie.ts';
import { useInviteWords } from '../../invite/use-invite-words.ts';
import { AccountFrame } from '../account-area.tsx';
import {
  joinByFriend,
  useMyInvites,
  useReceived,
  type JoinAnswer,
  type MyInvites,
} from './invite-api.ts';
import { InviteCounts, InvitesFailed, ReceivedCard } from './invite-cards.tsx';
import { InviteShare } from './invite-share.tsx';

/** What the rewards are and what they take, for the buyer and the friend. */
function Terms({ invites: { mine, friend, maxRewarded } }: { readonly invites: MyInvites }) {
  const t = useTranslations('account.invite');
  const within = useTranslations('invite.friend');
  const { moneyOf, rewardOf, couponTermsOf, pointsWhereOf } = useInviteWords();
  // Once, also when both sides get points.
  const pointsWhere = pointsWhereOf(friend.reward) || pointsWhereOf(mine);
  const sides = [
    { key: 'friend-gets', reward: friend.reward },
    { key: 'you-get', reward: mine },
  ] as const;
  return (
    <section className="ac-card" aria-labelledby="ivp-how">
      <h2 id="ivp-how">{t('how')}</h2>
      <dl className="ivp-gets">
        {sides.map(({ key, reward }) => (
          <div key={key}>
            <dt>{t(key)}</dt>
            <dd>
              <b>{rewardOf(reward)}</b>
              {couponTermsOf(reward) === '' ? null : <span>{couponTermsOf(reward)}</span>}
            </dd>
          </div>
        ))}
      </dl>
      <ul className="club-rules">
        <li>{t('rule-new')}</li>
        <li>
          {friend.minOrder === null
            ? t('rule-any')
            : t('rule-from', { amount: moneyOf(friend.minOrder) })}{' '}
          {within('within', { days: friend.days })}
        </li>
        <li>{t('rule-max', { count: maxRewarded })}</li>
        <li>{t('rule-check')}</li>
        {pointsWhere === '' ? null : <li>{pointsWhere}</li>}
      </ul>
    </section>
  );
}

/** The box for a friend's code, for a buyer who came without the link. */
function CodeBox({ onJoined }: { readonly onJoined: () => Promise<void> }) {
  const t = useTranslations('account.invite');
  const said = useTranslations('invite.friend');
  const [code, setCode] = useState('');
  const [error, setError] = useState<'empty' | Exclude<JoinAnswer, 'joined'> | null>(null);
  const [busy, setBusy] = useState(false);
  const [isJoined, setIsJoined] = useState(false);
  const done = useRef<HTMLParagraphElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const text = code.trim();
    setBusy(text !== '');
    setError(null);
    const answer = text === '' ? 'empty' : await joinByFriend(text);
    if (answer === 'joined') {
      clearInvite();
      await onJoined();
      // Still here only when the invite could not be read again: it is on the account all the same.
      setIsJoined(true);
      requestAnimationFrame(() => done.current?.focus());
      return;
    }
    setBusy(false);
    setError(answer);
    input.current?.focus();
  };
  if (isJoined) {
    return (
      <p className="ac-note" role="status" ref={done} tabIndex={-1}>
        <Icon name="check" />
        <span>{said('joined')}</span>
      </p>
    );
  }
  return (
    <section className="ac-card" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`}>{t('enter-title')}</h2>
      <form className="rw-add ivp-enter" noValidate onSubmit={(event) => void submit(event)}>
        <label htmlFor={id}>{t('enter')}</label>
        <div>
          <input
            ref={input}
            id={id}
            dir="ltr"
            value={code}
            maxLength={64}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            readOnly={busy}
            aria-invalid={error !== null}
            aria-describedby={error === null ? undefined : `${id}-e`}
            onChange={(event) => {
              setCode(event.target.value);
              setError(null);
            }}
          />
          <button type="submit" className="btn ghost" aria-disabled={busy}>
            {said(busy ? 'using' : 'use')}
          </button>
        </div>
        {error === null ? null : (
          <p id={`${id}-e`} className="rw-err" role="alert">
            {error === 'empty' || error === 'not-found' || error === 'signed-out'
              ? t(`refused.${error}`)
              : said(error)}
          </p>
        )}
      </form>
    </section>
  );
}

/**
 * `/account/invite` (marketing plan PR 3.4): the buyer's own invite to share, how their invites stand,
 * and the invite they came by. While no program is on, or only one in test mode, nothing is offered;
 * an invite the buyer came by before stays, under its own terms.
 */
export function InvitePage() {
  const t = useTranslations('account.invite');
  const title = useTranslations('account.titles')('invite');
  const { worthOf } = useInviteWords();
  const mine = useMyInvites();
  const received = useReceived();
  const [joined, setJoined] = useState(false);
  if (mine.state.kind === 'loading' || received.state.kind === 'loading') {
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
  const invites = mine.state.kind === 'ok' ? mine.state.value : null;
  const got = received.state.kind === 'ok' ? received.state.value : null;
  const givesPoints =
    invites !== null && (invites.mine.points !== null || invites.friend.reward.points !== null);
  const isFull = invites !== null && invites.rewarded >= invites.maxRewarded;
  const card = got?.invite ? <ReceivedCard invite={got.invite} focus={joined} /> : null;
  // One that asks for something stands first; one that is over stands after the buyer's own link.
  const isFirst = got?.invite?.state === 'waiting';
  const isFailed = mine.state.kind === 'failed' || received.state.kind === 'failed';
  return (
    <AccountFrame title={title}>
      {isFirst ? card : null}
      {isFailed ? (
        <InvitesFailed
          part={mine.state.kind === 'failed' ? 'failed' : 'failed-received'}
          next={['ivp-h', 'ivp-got-h', 'ivp-off-h']}
          retry={() =>
            Promise.all([
              mine.state.kind === 'failed' ? mine.reload() : null,
              received.state.kind === 'failed' ? received.reload() : null,
            ])
          }
        />
      ) : null}
      {invites === null ? (
        isFailed || got?.invite ? null : (
          <section className="ac-empty">
            <Icon name="gift" />
            <h2 id="ivp-off-h" tabIndex={-1}>
              {t('off-title')}
            </h2>
            <p>{t('off-body')}</p>
          </section>
        )
      ) : (
        <>
          <section className="ac-card" aria-labelledby="ivp-h">
            <h2 id="ivp-h" className="ivp-give" tabIndex={-1}>
              {/* "Give 500 points" would read as points of the buyer's own. */}
              {t(givesPoints ? 'give-get-points' : 'give-get', {
                give: worthOf(invites.friend.reward),
                get: worthOf(invites.mine),
              })}
            </h2>
            {isFull ? (
              <p className="ivp-text">{t('full', { count: invites.maxRewarded })}</p>
            ) : invites.code === null ? (
              <>
                <p className="ivp-text">{t('order-first')}</p>
                {/* The invite they came by, above, leads to the shop already. */}
                {got?.invite?.expiresAt ? null : (
                  <Link className="btn" href="/">
                    {t('received.shop')}
                  </Link>
                )}
              </>
            ) : (
              <>
                <p className="ivp-text">{t('lead')}</p>
                <InviteShare code={invites.code} friend={invites.friend} />
              </>
            )}
          </section>
          {invites.code === null ? null : (
            <section className="ac-card" aria-labelledby="ivp-counts">
              <h2 id="ivp-counts">{t('yours')}</h2>
              <InviteCounts invites={invites} />
            </section>
          )}
          <Terms invites={invites} />
        </>
      )}
      {isFirst ? null : card}
      {got?.canJoin ? (
        <CodeBox
          onJoined={async () => {
            setJoined(true);
            await received.reload();
          }}
        />
      ) : null}
    </AccountFrame>
  );
}
