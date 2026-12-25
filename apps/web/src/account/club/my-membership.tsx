'use client';

import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { useStore } from '../../shell/store-context.tsx';
import type { PlanSection } from '../../storefront/types.ts';
import { useClub } from './club-api.ts';
import { ClubCard, ClubMore, ClubUnknown } from './club-card.tsx';

type Section = Extract<PlanSection, { kind: 'my-membership' }>;

/**
 * The `my-membership` module of a plan page (membership plan section 13): the member card of the
 * buyer account for a signed-in buyer, the way to log in for everyone else. The page itself is the
 * same for everyone, so who is reading is known only in the browser: until then the card holds its
 * place, and with no JavaScript it reads as for a signed-out visitor.
 */
export function MyMembership({ section }: { readonly section: Section }) {
  // One root for every state: the count of modules seen on a page watches the element it finds first.
  return (
    <div className="club-place">
      <Card section={section} />
    </div>
  );
}

function Card({ section }: { readonly section: Section }) {
  const t = useTranslations('account');
  const { customer, sessionReady, setLoginOpen } = useStore();
  // The log-in button went away with the log-in: the card that took its place takes the focus.
  const [asked, setAsked] = useState(false);
  const id = useId();
  if (sessionReady && customer !== null) return <SignedIn section={section} asked={asked} />;
  const text = (
    <p className="club-note">
      <bdi>{section.signedOutText ?? t('club.signed-out')}</bdi>
    </p>
  );
  return (
    <section
      className="ac-card club-card club-module"
      aria-labelledby={id}
      aria-busy={!sessionReady}
    >
      <h2 id={id}>
        <bdi>{section.title ?? t('club.level')}</bdi>
      </h2>
      {sessionReady ? (
        <>
          {text}
          <button
            type="button"
            className="btn"
            aria-haspopup="dialog"
            onClick={() => {
              setAsked(true);
              setLoginOpen(true, { for: 'club' });
            }}
          >
            {t('auth.tabs')}
          </button>
        </>
      ) : (
        <noscript>
          {text}
          <a className="btn" href="/account">
            {t('auth.tabs')}
          </a>
        </noscript>
      )}
    </section>
  );
}

/** Mounted once somebody is signed in, so its read starts as `loading`, never as "no club". */
function SignedIn({ section, asked }: { readonly section: Section; readonly asked: boolean }) {
  const t = useTranslations('account.club');
  const { state, retry, retrying } = useClub();
  const [retried, setRetried] = useState(false);
  const id = useId();
  const title = <bdi>{section.title ?? t('level')}</bdi>;
  switch (state.kind) {
    // The club is not for this buyer (paused for them): nothing to say about a level.
    case 'off':
      return null;
    case 'loading':
      return (
        <section className="ac-card club-card club-module" aria-labelledby={id} aria-busy="true">
          <h2 id={id}>{title}</h2>
          <p className="club-note">{t('checking')}</p>
        </section>
      );
    // Unlike on the account home, a failed read is said: this page is open only while a club is on.
    case 'failed':
    case 'unknown':
      return (
        <ClubUnknown
          title={title}
          retrying={retrying}
          retry={() => {
            setRetried(true);
            retry();
          }}
        />
      );
    case 'ok':
      return (
        <ClubCard
          club={state.club}
          // The buyer's orders are not read here; "your next order" is right for a first one too.
          ordered
          title={title}
          intro={section.signedInText}
          focus={asked || retried}
        >
          <ClubMore />
        </ClubCard>
      );
  }
}
