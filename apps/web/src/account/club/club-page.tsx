'use client';

import { useTranslations } from 'next-intl';
import { notFound } from 'next/navigation';
import { useState } from 'react';
import { AccountFrame } from '../account-area.tsx';
import { useClub } from './club-api.ts';
import { ClubBenefits, ClubCard, ClubUnknown } from './club-card.tsx';
import { useClubWords } from './use-club-words.ts';
import { useOrdered } from './you-club.tsx';

/**
 * `/account/club`: the level and the way to the next one, what the level gives and how it is counted.
 * While the club is off this is the "not found" page, as the server already answers a signed-in buyer
 * (app/account/club/page.tsx); here for a buyer who signs in on this address.
 */
export function ClubPage() {
  const t = useTranslations('account.club');
  const title = useTranslations('account.titles')('club');
  const { state, retry, retrying } = useClub();
  const [asked, setAsked] = useState(false);
  const ordered = useOrdered();
  const { rulesOf } = useClubWords();
  if (state.kind === 'off') notFound();
  const again = () => {
    setAsked(true);
    retry();
  };
  if (state.kind === 'loading') {
    return (
      <AccountFrame title={title}>
        <section className="ac-card club-card" aria-busy="true">
          <p className="club-note">{t('checking')}</p>
        </section>
      </AccountFrame>
    );
  }
  if (state.kind !== 'ok') {
    return (
      <AccountFrame title={title}>
        <ClubUnknown title={t('level')} retry={again} retrying={retrying} />
      </AccountFrame>
    );
  }
  const { club } = state;
  const rules = rulesOf(club);
  return (
    <AccountFrame title={title}>
      <ClubCard club={club} ordered={ordered} title={t('level')} focus={asked} />
      {club.benefits !== null && club.benefits.length === 0 ? null : (
        <section className="ac-card club-card" aria-labelledby="club-benefits-h">
          <h2 id="club-benefits-h">{t('benefits.title')}</h2>
          {club.benefits === null ? (
            <>
              <p className="club-note">{t(retrying ? 'checking' : 'unknown')}</p>
              <button
                type="button"
                className="btn ghost small"
                aria-disabled={retrying}
                onClick={retrying ? undefined : again}
              >
                {t('retry')}
              </button>
            </>
          ) : (
            <ClubBenefits benefits={club.benefits} />
          )}
        </section>
      )}
      {rules.length === 0 ? null : (
        <section className="ac-card club-card" aria-labelledby="club-rules-h">
          <h2 id="club-rules-h">{t('rules.title')}</h2>
          <ul className="club-rules">
            {rules.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
        </section>
      )}
    </AccountFrame>
  );
}
