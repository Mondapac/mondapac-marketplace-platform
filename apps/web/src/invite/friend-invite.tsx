'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { joinByFriend, readReceived, type JoinAnswer } from '../account/invite/invite-api.ts';
import { Icon } from '../icons/icon.tsx';
import { useStore } from '../shell/store-context.tsx';
import { useCountedBanner } from './banner-shown.ts';
import type { FriendOffer } from './friend-offer.ts';
import { clearInvite, keepFriendCode, readFriendCode } from './invite-cookie.ts';
import { useInviteWords } from './use-invite-words.ts';

// A friend's invite link (marketing plan PR 3.4): the page it opens, and the prompt of a buyer who
// signed up or in after it. Nothing is used without a click, and a refusal gives no reason: the site
// does not know one, and must not guess at one.

/** The page of `/invite/friend/<code>`: what the friend gets, what it takes, and the way in. */
export function FriendInvite({
  code,
  offer,
}: {
  readonly code: string;
  readonly offer: FriendOffer;
}) {
  const t = useTranslations('invite');
  const store = useTranslations('store')('title');
  const { worthOf, rewardOf, termsOf, orderOf } = useInviteWords();
  const { customer, sessionReady, live, setLoginOpen } = useStore();
  const signedIn = customer !== null;
  useCountedBanner();
  useEffect(() => {
    if (sessionReady && !signedIn) keepFriendCode(code);
  }, [code, sessionReady, signedIn]);
  const terms = termsOf(offer.reward);
  return (
    <div className="invf">
      <section className="invf-hero" aria-labelledby="invf-h">
        <span className="invf-ic" aria-hidden="true">
          <Icon name="gift" />
        </span>
        <h1 id="invf-h">{t('friend.title', { store })}</h1>
        <p className="invf-lead">
          {t(offer.reward.total.amount === 0 ? 'friend.lead-points' : 'friend.lead', {
            amount: worthOf(offer.reward),
          })}
        </p>
        {signedIn && live ? (
          <FriendPanel code={code} />
        ) : (
          <div className="ac-acts">
            <Link className="btn" href="/account?create=1">
              {t('create-account')}
            </Link>
            <button
              className="btn ghost"
              type="button"
              onClick={() => setLoginOpen(true, { for: 'invite' })}
            >
              {t('sign-in')}
            </button>
          </div>
        )}
      </section>
      <section className="ac-card" aria-labelledby="invf-how">
        <h2 id="invf-how">{t('friend.how')}</h2>
        <ol className="invf-steps">
          <li>{t('friend.step-account')}</li>
          <li>
            {orderOf(offer.minOrder)} {t('friend.within', { days: offer.days })}
          </li>
          <li>
            {t('friend.step-reward')} <b>{rewardOf(offer.reward)}</b>
            {terms === '' ? null : <span className="invf-terms">{terms}</span>}
          </li>
        </ol>
        <p className="rw-note ivp-text">{t('friend.new-only')}</p>
      </section>
    </div>
  );
}

/**
 * The same page while it cannot be read what the invite gives. Nothing says that the link is over:
 * Try again reads the page again at the link's own address.
 */
export function FriendInviteUnread() {
  const t = useTranslations('invite.friend');
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [isTried, setTried] = useState(false);
  const again = () => {
    setTried(true);
    startTransition(() => router.refresh());
  };
  return (
    <div className="invf">
      <section className="invf-hero" aria-labelledby="invf-h">
        <span className="invf-ic" aria-hidden="true">
          <Icon name="gift" />
        </span>
        <h1 id="invf-h">{t('unread-title')}</h1>
        <p className="invf-lead">{t('unread')}</p>
        <div className="ac-acts">
          <button
            className="btn"
            type="button"
            aria-disabled={pending}
            onClick={pending ? undefined : again}
          >
            {t(pending ? 'unread-trying' : 'unread-again')}
          </button>
        </div>
        <p className="invf-lead" role="status">
          {isTried && !pending ? t('unread-still') : null}
        </p>
      </section>
    </div>
  );
}

/** The answers after which the same code can be tried once more. */
const AGAIN: ReadonlySet<string> = new Set<JoinAnswer>(['failed', 'throttled', 'signed-out']);

/**
 * "Use the invite" for a signed-in buyer. A buyer who cannot use one is told at once, not after a
 * click; one who already used one is not asked again. `frame`: the prompt of the shell, in a box of
 * its own, which is nothing at all once it has nothing to say.
 */
export function FriendPanel({ code, frame }: { readonly code: string; readonly frame?: string }) {
  const t = useTranslations('invite');
  const { setLoginOpen } = useStore();
  const [state, setState] = useState<'checking' | 'ask' | 'busy' | 'gone' | JoinAnswer>('checking');
  const said = useRef<HTMLParagraphElement>(null);
  const forget = () => {
    // On the link's own page a signed-in buyer has no kept code, or another one: only this one goes.
    if (readFriendCode() === code) clearInvite();
  };

  useEffect(() => {
    let current = true;
    void readReceived().then((result) => {
      if (!current) return;
      // What cannot be read is asked anyway: using the code has the last word.
      if (result.kind !== 'ok' || result.value.canJoin) return setState('ask');
      forget();
      setState(result.value.invite === null ? 'not-eligible' : 'joined');
    });
    return () => {
      current = false;
    };
    // The code is the panel's key: another code is another panel.
  }, []);

  const use = async () => {
    setState('busy');
    const answer = await joinByFriend(code);
    // Kept while the buyer can try again.
    if (!AGAIN.has(answer)) forget();
    setState(answer);
    // The button is gone: what became of it takes the focus.
    requestAnimationFrame(() => said.current?.focus());
  };

  if (state === 'gone' || (state === 'checking' && frame !== undefined)) return null;
  const isOpen = state === 'ask' || state === 'busy' || AGAIN.has(state);
  const body = (
    <div className="inv-join" role="group" aria-label={t('friend.panel')}>
      {state === 'checking' ? <p>{t('friend.checking')}</p> : null}
      {isOpen && frame !== undefined ? <p>{t('friend.prompt')}</p> : null}
      {state === 'checking' || state === 'ask' || state === 'busy' ? null : (
        <p className="ac-note" role="status" ref={said} tabIndex={-1}>
          <Icon name={state === 'joined' ? 'check' : 'info'} />
          <span>{t(`friend.${state}`)}</span>
        </p>
      )}
      <div className="ac-acts">
        {state === 'signed-out' ? (
          <button
            className="btn"
            type="button"
            onClick={() => {
              setLoginOpen(true, { for: 'invite' });
              setState('ask');
            }}
          >
            {t('sign-in')}
          </button>
        ) : isOpen ? (
          <button
            className="btn"
            type="button"
            aria-disabled={state === 'busy'}
            onClick={state === 'busy' ? undefined : () => void use()}
          >
            {t(state === 'busy' ? 'friend.using' : 'friend.use')}
          </button>
        ) : null}
        {state === 'joined' ? (
          <Link className="btn ghost" href="/account/invite" onClick={() => setState('gone')}>
            {t('friend.see')}
          </Link>
        ) : null}
        {frame === undefined || state === 'busy' ? null : (
          <button
            className="btn ghost"
            type="button"
            onClick={() => {
              forget();
              setState('gone');
            }}
          >
            {t(isOpen ? 'decline' : 'dismiss')}
          </button>
        )}
      </div>
    </div>
  );
  return frame === undefined ? body : <div className={frame}>{body}</div>;
}
