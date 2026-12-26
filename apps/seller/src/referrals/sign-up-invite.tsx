'use client';

import { Banner } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { useLinkToken } from '../auth/link-token.ts';
import {
  forgetInvite,
  inviteCodeOf,
  inviteIn,
  keepInvite,
  openInvite,
  recallInvite,
  type InviteOffer,
} from './invite-code.ts';
import { SideReward } from './referral-words.tsx';

type Invite =
  | { readonly state: 'none' }
  | { readonly state: 'not-found' }
  | { readonly state: 'offer'; readonly offer: InviteOffer };

/**
 * The invite link's code on the sign-up page: taken out of the address bar and kept in this tab for
 * step 1 of the setup, where the shop joins. A code that cannot be read now is kept and nothing is
 * said; one that does not work is said and dropped. Neither holds up the sign-up.
 */
export function useSignUpInvite(): Invite {
  const link = useLinkToken();
  const [invite, setInvite] = useState<Invite>({ state: 'none' });
  useEffect(() => {
    if (link.state === 'checking') return undefined;
    const carried = link.state === 'present' ? inviteIn(link.token) : null;
    const code = carried === null ? recallInvite() : inviteCodeOf(carried);
    if (code === null) {
      if (carried !== null) {
        forgetInvite();
        setInvite({ state: 'not-found' });
      }
      return undefined;
    }
    keepInvite(code);
    let left = false;
    void openInvite(code).then((opened) => {
      if (opened.kind === 'not-found' && recallInvite() === code) forgetInvite();
      if (left) return;
      if (opened.kind === 'offer') setInvite({ state: 'offer', offer: opened.offer });
      else if (opened.kind === 'not-found') setInvite({ state: 'not-found' });
    });
    return () => {
      left = true;
    };
  }, [link]);
  return invite;
}

export function SignUpInvite({ invite }: { readonly invite: Invite }) {
  const t = useTranslations('referrals.join');
  if (invite.state === 'none') return null;
  if (invite.state === 'not-found') {
    return (
      <Banner tone="attention" title={t('link-not-found.title')}>
        <p>{t('link-not-found.body')}</p>
      </Banner>
    );
  }
  const { store, terms } = invite.offer;
  const { shop } = terms;
  const rewarded = shop.rate !== null || shop.amount !== null;
  const early = terms.shopRateStart === 'APPROVAL' && shop.rate !== null;
  // Short, so the form stays in view on a phone: step 1 shows the goal and the start in full.
  return (
    <Banner tone="info" title={t('invited-by', { store: store.name })}>
      {rewarded ? (
        <>
          <p>{t(early ? 'offer-approval' : 'offer-goal')}</p>
          <SideReward reward={shop} currency={terms.currency} />
        </>
      ) : null}
      <p>{t('kept')}</p>
    </Banner>
  );
}
